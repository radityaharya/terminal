import { expect, test } from "bun:test"
import { readNumber, stepped, written } from "./number"

test("reads back what it writes", () => {
  expect(written(50000)).toBe("50,000")
  expect(readNumber(written(200000), true)).toBe(200000)
  expect(readNumber(written(13.5), false)).toBe(13.5)
})

test("never takes a separator in thousands for decimals", () => {
  for (const text of ["50000", "50.000", "50 000", "50,00 0"]) expect(readNumber(text, true)).toBe(50000)
  // One digit was deleted from 50,000.
  expect(readNumber("50,00", true)).toBe(5000)
})

test("takes a comma or a point for decimals in small numbers", () => {
  expect([readNumber("13,5", false), readNumber("13.5", false), readNumber(".5", false), readNumber("１３", false)]).toEqual([13.5, 13.5, 0.5, 13])
})

test("refuses what is no number", () => {
  for (const text of ["", " ", ".", "-3", "1e3", "12px", "1.2.3"]) expect(readNumber(text, false)).toBeNull()
})

test("steps without rounding errors, and stops at the ends", () => {
  expect(stepped(13.1, 0.5, 6, 48)).toBe(13.6)
  expect(stepped(48, 0.5, 6, 48)).toBe(48)
  expect(stepped(500, -1000, 0, 200000)).toBe(0)
})
