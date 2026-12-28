import { expect, test } from "bun:test"
import { arrange, growPane, heirOf, LEAST, type LayoutNode, neighbour, paneIds, putBack, removePane, setRatio, splitPane, spotOf } from "./layout"

const pane = (id: string): LayoutNode => ({ type: "pane", id })

/** a on the left, b over c on the right. */
const nested = splitPane(
  splitPane(pane("a"), "a", "row", { split: "s1", pane: "b" }),
  "b",
  "column",
  { split: "s2", pane: "c" },
)

test("splits nest and keep reading order", () => {
  expect(paneIds(nested)).toEqual(["a", "b", "c"])
  expect(arrange(nested).panes.get("c")).toEqual({ left: 0.5, top: 0.5, width: 0.5, height: 0.5 })
  expect(arrange(nested).dividers.map((divider) => divider.split.id)).toEqual(["s1", "s2"])
})

test("splitting an unknown pane changes nothing", () => {
  expect(splitPane(nested, "missing", "row", { split: "x", pane: "y" })).toBe(nested)
})

test("a removed pane goes back to its spot, with its size", () => {
  const sized = setRatio(setRatio(nested, "s1", 0.3), "s2", 0.8)
  for (const id of ["a", "b", "c"]) {
    const [spot, left] = [spotOf(sized, id), removePane(sized, id)]
    expect(spot && left && putBack(left, spot, id)).toEqual(sized)
  }
  const spot = spotOf(sized, "b")
  expect(spot && paneIds(putBack(pane("d"), spot, "b"))).toEqual(["b", "d"])
})

test("closing a pane gives its space to its neighbour", () => {
  const left = removePane(nested, "b")
  expect(left && arrange(left).panes.get("c")).toEqual({ left: 0.5, top: 0, width: 0.5, height: 1 })
  expect(removePane(pane("a"), "a")).toBeNull()
  expect(removePane(nested, "missing")).toBe(nested)
})

test("the pane that gets the space of a closed one is beside it", () => {
  expect(heirOf(nested, "c")).toBe("b")
  expect(heirOf(nested, "b")).toBe("c")
  expect(heirOf(setRatio(nested, "s2", 0.3), "a")).toBe("c")
  expect(heirOf(pane("a"), "a")).toBeUndefined()
})

test("focus moves to the touching pane", () => {
  expect(neighbour(nested, "a", "right")).toBe("b")
  expect(neighbour(nested, "c", "left")).toBe("a")
  expect(neighbour(nested, "c", "up")).toBe("b")
  expect(neighbour(nested, "a", "left")).toBeUndefined()
  expect(neighbour(setRatio(nested, "s2", 0.3), "a", "right")).toBe("c")
})

test("growing moves the nearest divider the right way", () => {
  const width = (node: LayoutNode, id: string) => arrange(node).panes.get(id)?.width
  expect(width(growPane(nested, "a", "row", 0.1), "a")).toBeCloseTo(0.6)
  expect(width(growPane(nested, "c", "row", 0.1), "c")).toBeCloseTo(0.6)
  const taller = growPane(nested, "c", "column", 0.1)
  expect(arrange(taller).panes.get("c")?.height).toBeCloseTo(0.6)
  expect(growPane(pane("a"), "a", "row", 0.1)).toEqual(pane("a"))
})

test("a pane never shrinks away", () => {
  expect(arrange(setRatio(nested, "s1", -3)).panes.get("a")?.width).toBeCloseTo(0.08)
  expect(arrange(growPane(nested, "a", "row", 5)).panes.get("b")?.width).toBeCloseTo(0.08)
})

const room = { width: 1000, height: 600 }
const sizes = (node: LayoutNode, { width, height } = room) =>
  Object.fromEntries([...arrange(node).panes].map(([id, rect]) => [id, [Math.round(rect.width * width), Math.round(rect.height * height)]]))

test("a divider stops where a pane would get too small", () => {
  expect(sizes(setRatio(nested, "s1", -3, room)).a[0]).toBe(LEAST.width)
  expect(sizes(setRatio(nested, "s1", 3, room)).b[0]).toBe(LEAST.width)
  expect(sizes(setRatio(nested, "s2", 0, room)).b[1]).toBe(LEAST.height)
  expect(sizes(growPane(nested, "c", "column", 5, room)).b[1]).toBe(LEAST.height)
  expect(sizes(growPane(nested, "a", "row", -5, room)).a[0]).toBe(LEAST.width)
})

test("a divider also stops for a pane deeper in", () => {
  const three = setRatio(splitPane(nested, "b", "row", { split: "s3", pane: "d" }), "s3", 0.75, room)
  const moved = sizes(setRatio(three, "s1", 1, room))
  expect(moved.d[0]).toBe(LEAST.width)
  expect(moved.b[0]).toBe(LEAST.width * 3)
})

test("panes that are too small already never jump, and can only grow", () => {
  const small = { width: 200, height: 200 }
  expect(setRatio(nested, "s1", 0.1, small)).toEqual(nested)
  expect(setRatio(nested, "s1", 0.9, small)).toEqual(nested)
  const uneven = setRatio(nested, "s1", 0.1)
  expect(setRatio(uneven, "s1", 0.05, room)).toEqual(uneven)
  expect(sizes(setRatio(uneven, "s1", 0.11, room)).a[0]).toBe(110)
})
