import { expect, test } from "bun:test"
import { sizeText } from "./text"

test("sizes are said in words people use", () => {
  expect([sizeText(12), sizeText(2048), sizeText(4.2 * 1024 * 1024), sizeText(230 * 1024 * 1024)]).toEqual(["12 bytes", "2 KB", "4.2 MB", "230 MB"])
})
