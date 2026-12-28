import { expect, test } from "bun:test"
import { MOST, waitAfter } from "./retry"

test("each failure in a row waits longer, up to a limit", () => {
  expect([1, 2, 3, 4].map(waitAfter)).toEqual([2000, 4000, 8000, 16_000])
  expect([5, 50, 5000].map(waitAfter)).toEqual([MOST, MOST, MOST])
})
