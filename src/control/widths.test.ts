import { expect, test } from "bun:test"
import type { Settings } from "@/ipc/bindings"
import { chosenFor, leastTab, limitWidth, pageOf, widthOf } from "./widths"

test("widths stay inside their limits and what fits", () => {
  expect([10, 200.4, 9000].map((width) => limitWidth("tabWidth", width))).toEqual([96, 200, 400])
  expect([10, 9000].map((width) => limitWidth("sidebarWidth", width))).toEqual([180, 480])
  expect(limitWidth("toolWidth", 900, 416)).toBe(416)
  expect(limitWidth("toolWidth", 900, 16)).toBe(320)
})

test("a drag shows before it is saved, and settings without widths use the usual ones", () => {
  const settings = { toolWidth: 500 } as Settings
  expect(widthOf({ settings, resizing: null }, "toolWidth")).toBe(500)
  expect(widthOf({ settings, resizing: { part: "toolWidth", width: 420 } }, "toolWidth")).toBe(420)
  expect(widthOf({ settings, resizing: { part: "toolWidth", width: 420 } }, "tabWidth")).toBe(192)
  expect(widthOf({ settings, resizing: null }, "sidebarWidth")).toBe(224)
})

test("tabs shrink before some are hidden, and hidden ones leave whole tabs", () => {
  expect([96, 192, 400].map(leastTab)).toEqual([96, 144, 300])
  expect(pageOf(4, 600, 192)).toBeNull()
  for (const width of [96, 192, 400]) {
    const page = pageOf(30, 610, width)
    expect(page && page.fitting * (page.width + 4)).toBeCloseTo(610)
    expect(page?.width).toBeGreaterThanOrEqual(leastTab(width))
  }
})

test("dragging always goes the way of the pointer", () => {
  expect(chosenFor(210, 192, 192, false)).toBeCloseTo(210)
  expect(chosenFor(140, 150, 192, false)).toBe(140)
  expect(chosenFor(160, 150, 192, false)).toBeGreaterThan(192)
  expect(chosenFor(140, 150, 192, true)).toBeLessThan(192)
  expect(chosenFor(160, 150, 192, true)).toBeGreaterThan(192)
})
