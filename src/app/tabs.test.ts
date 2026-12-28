import { expect, test } from "bun:test"
import type { LayoutNode } from "@/control/layout"
import { placesOf } from "./tabs"

const pane = (id: string): LayoutNode => ({ type: "pane", id })
const split = (direction: "row" | "column", first: LayoutNode, second: LayoutNode, ratio = 0.5): LayoutNode => ({ type: "split", id: "split", direction, ratio, first, second })
const places = (root: LayoutNode) => Object.fromEntries(placesOf(root))

test("panes are told apart by where they are", () => {
  expect(places(split("row", pane("a"), pane("b")))).toEqual({ a: "Left", b: "Right" })
  expect(places(split("row", pane("a"), split("column", pane("b"), pane("c"), 0.3), 0.7))).toEqual({ a: "Left", b: "Top right", c: "Bottom right" })
})

test("panes in the same place are numbered", () => {
  const columns = split("row", pane("a"), split("row", pane("b"), split("row", pane("c"), pane("d"))))
  expect(places(columns)).toEqual({ a: "Left", b: "Middle 1", c: "Middle 2", d: "Right" })
})
