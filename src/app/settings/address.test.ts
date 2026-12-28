import { expect, test } from "bun:test"
import { wholeAddress } from "./address"

test("adds the start of an address, unencrypted for this computer only", () => {
  expect(wholeAddress(" localhost:11434/v1 ")).toBe("http://localhost:11434/v1")
  expect(wholeAddress("127.0.0.1:11434/v1")).toBe("http://127.0.0.1:11434/v1")
  expect(wholeAddress("[::1]:8080")).toBe("http://[::1]:8080")
  expect(wholeAddress("api.example.test/v1")).toBe("https://api.example.test/v1")
  expect(wholeAddress("192.0.2.1:8080/v1")).toBe("https://192.0.2.1:8080/v1")
  expect(wholeAddress("localhost.example.test")).toBe("https://localhost.example.test")
})

test("leaves everything else as it was typed", () => {
  for (const text of ["", "h", "http://example.test/v1", "https://example.test", "ftp://example.test", "someone@example.test", "two words.test"]) expect(wholeAddress(text)).toBe(text)
})
