import { expect, test } from "bun:test"
import { topOfNotice } from "./noticePlace"

const room = { top: 48, bottom: 492 }

test("a notice is at the top, unless something is in use there", () => {
  expect(topOfNotice(40, room, [])).toBe(56)
  expect(topOfNotice(40, room, [{ top: 440, bottom: 480 }])).toBe(56)
  expect(topOfNotice(40, room, [{ top: 60, bottom: 100 }])).toBe(444)
})

test("a notice stays where it is until the line being typed reaches it", () => {
  expect(topOfNotice(40, room, [{ top: 300, bottom: 360 }], 444)).toBe(444)
  expect(topOfNotice(40, room, [{ top: 420, bottom: 480 }], 444)).toBe(56)
})

test("a notice goes between what is taken, and covers the line being typed last of all", () => {
  expect(topOfNotice(40, room, [{ top: 430, bottom: 490 }, { top: 48, bottom: 96 }])).toBe(104)
  expect(topOfNotice(400, room, [{ top: 60, bottom: 80 }, { top: 470, bottom: 490 }])).toBe(84)
  // Nothing smaller fits, and it never leaves the room at the top.
  expect(topOfNotice(600, room, [{ top: 60, bottom: 80 }])).toBe(56)
})
