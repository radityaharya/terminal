import { expect, test } from "bun:test"
import { previewRows } from "./look"

test("the preview shows whole rows only, and always one", () => {
  expect(previewRows(13, 3)).toEqual({ height: 20, count: 4 })
  expect(previewRows(6, 0).count).toBe(4)
  expect(previewRows(24, 3).count).toBe(2)
  expect(previewRows(48, 24)).toEqual({ height: 87, count: 1 })
})
