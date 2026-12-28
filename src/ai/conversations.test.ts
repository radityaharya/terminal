import { expect, test } from "bun:test"
import { dayOf, isFound, isKept, titleOf } from "./conversations"
import type { Conversation } from "./assistant"

const said = (...texts: string[]) => ({ entries: texts.map((text, id) => ({ id, type: "user", text })) }) as unknown as Conversation

test("a title is the first line of the first message", () => {
  expect(titleOf([])).toBe("New conversation")
  expect(titleOf(said("why did it fail?\nsee above", "and now?").entries)).toBe("why did it fail?")
  expect(titleOf(said("x".repeat(500)).entries)).toHaveLength(200)
})

test("search wants every word, in any message", () => {
  expect(isFound(said("Why does Tax fail", "on the invoice"), "tax INVOICE")).toBe(true)
  expect(isFound(said("Why does Tax fail"), "tax invoice")).toBe(false)
  expect(isFound(said("anything"), "")).toBe(true)
})

test("conversations are grouped by day", () => {
  const now = new Date(2026, 2, 10, 0, 30).getTime()
  expect(dayOf(now, now)).toBe("Today")
  expect(dayOf(now - 3_600_000, now)).toBe("Yesterday")
  expect(dayOf(now - 48 * 3_600_000, now)).toBe("Earlier")
})

test("an empty one isn't kept", () => {
  const with_ = (entries: unknown[], draft: string) => isKept({ store: { getState: () => ({ entries, draft }) } } as never)
  expect([with_([], " "), with_([], "half"), with_([1], "")]).toEqual([false, true, true])
})
