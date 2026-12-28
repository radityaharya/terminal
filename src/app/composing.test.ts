import { expect, test } from "bun:test"
import { isComposing } from "./composing"

test("keys belong to the input method up to the press that ends the word", () => {
  expect(isComposing({ isComposing: true, keyCode: 13 })).toBe(true)
  expect(isComposing({ isComposing: false, keyCode: 229 })).toBe(true)
  expect(isComposing({ isComposing: false, keyCode: 13 })).toBe(false)
})
