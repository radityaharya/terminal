import { expect, test } from "bun:test"
import { hideLoneHeadings } from "./headings"

test("a heading shows only with most of the row below it", () => {
  const heading = (top: number) => ({ style: { visibility: "" }, nextElementSibling: { getBoundingClientRect: () => ({ top, height: 36 }) } })
  const headings = [heading(100), heading(182), heading(183), heading(400)]
  hideLoneHeadings({ getBoundingClientRect: () => ({ bottom: 200 }), querySelectorAll: () => headings } as unknown as HTMLElement)
  expect(headings.map(({ style }) => style.visibility)).toEqual(["", "", "hidden", "hidden"])
})
