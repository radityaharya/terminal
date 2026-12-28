import { expect, test } from "bun:test"
import { HIGH, MEDIUM, type Room, roomOf, SLACK, WIDE } from "./room"

const widths = (...sizes: number[]) => {
  let room: Room | null = null
  return sizes.map((size) => (room = roomOf(size, HIGH, room)).width)
}

test("a tool is compact, medium or wide by its own width", () => {
  for (const [size, width] of [[320, "compact"], [MEDIUM - 1, "compact"], [MEDIUM, "medium"], [WIDE - 1, "medium"], [WIDE, "wide"]] as const) expect(roomOf(size, HIGH, null).width).toBe(width)
})

test("an edge held at a limit doesn't switch back and forth", () => {
  expect(widths(MEDIUM, MEDIUM - 1, MEDIUM - SLACK, MEDIUM - SLACK - 1, MEDIUM - 1, MEDIUM)).toEqual(["medium", "medium", "medium", "compact", "compact", "medium"])
  expect(widths(WIDE, WIDE - SLACK, WIDE - SLACK - 1, WIDE - 1, WIDE)).toEqual(["wide", "wide", "medium", "medium", "wide"])
  expect(widths(1300, 320, 1300)).toEqual(["wide", "compact", "wide"])
})

test("a low window is told the same way", () => {
  expect([HIGH, HIGH - 1].map((height) => roomOf(320, height, null).low)).toEqual([false, true])
  const high = roomOf(320, HIGH, null)
  expect(roomOf(320, HIGH - SLACK, high).low).toBe(false)
  expect(roomOf(320, HIGH - 1, roomOf(320, HIGH - SLACK - 1, high)).low).toBe(true)
})

test("nothing changes between two limits", () => {
  const room = roomOf(600, 700, null)
  expect(roomOf(700, 800, room)).toBe(room)
})
