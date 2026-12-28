import { expect, test } from "bun:test"
import { contrastSteps, previewRows } from "./look"

test("the preview shows whole rows only, and always one", () => {
  expect(previewRows(13, 3)).toEqual({ height: 20, count: 4 })
  expect(previewRows(6, 0).count).toBe(4)
  expect(previewRows(24, 3).count).toBe(2)
  expect(previewRows(48, 24)).toEqual({ height: 87, count: 1 })
})

test("a contrast that is no step keeps its place among them", () => {
  expect(contrastSteps(3).map(({ label }) => label)).toEqual(["Off", "Low", "Medium", "High", "Highest"])
  expect(contrastSteps(5.5).map(({ value }) => value)).toEqual([1, 3, 4.5, 5.5, 7, 21])
  expect(contrastSteps(5.5)[3].label).toBe("Custom (5.5)")
})
