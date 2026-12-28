import type { Direction } from "@/ipc/bindings"

export type PaneNode = { type: "pane"; id: string }
export type SplitNode = {
  type: "split"
  id: string
  direction: Direction
  /** Share of the space the first child takes. */
  ratio: number
  first: LayoutNode
  second: LayoutNode
}
export type LayoutNode = PaneNode | SplitNode
export type Side = "left" | "right" | "up" | "down"

/** Fractions of the tab's area. */
export type Rect = { left: number; top: number; width: number; height: number }

const MIN_RATIO = 0.08
const WHOLE: Rect = { left: 0, top: 0, width: 1, height: 1 }

export const clampRatio = (ratio: number) => Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, ratio))

export function paneIds(node: LayoutNode): string[] {
  return node.type === "pane" ? [node.id] : [...paneIds(node.first), ...paneIds(node.second)]
}

export function splitPane(
  node: LayoutNode,
  target: string,
  direction: Direction,
  added: { split: string; pane: string },
): LayoutNode {
  if (node.type === "pane") {
    if (node.id !== target) return node
    const second: PaneNode = { type: "pane", id: added.pane }
    return { type: "split", id: added.split, direction, ratio: 0.5, first: node, second }
  }
  const first = splitPane(node.first, target, direction, added)
  const second = first === node.first ? splitPane(node.second, target, direction, added) : node.second
  return first === node.first && second === node.second ? node : { ...node, first, second }
}

/** The layout without a pane; its neighbour takes the space. Null when nothing is left. */
export function removePane(node: LayoutNode, target: string): LayoutNode | null {
  if (node.type === "pane") return node.id === target ? null : node
  const first = removePane(node.first, target)
  if (!first) return node.second
  const second = removePane(node.second, target)
  if (!second) return node.first
  return first === node.first && second === node.second ? node : { ...node, first, second }
}

/** Where a pane is in its split: `beside` is the pane or split that shares it. */
export type Spot = { split: string; direction: Direction; ratio: number; first: boolean; beside: string }

export function spotOf(node: LayoutNode, target: string): Spot | undefined {
  if (node.type === "pane") return undefined
  const { id: split, direction, ratio } = node
  if (node.first.id === target) return { split, direction, ratio, first: true, beside: node.second.id }
  if (node.second.id === target) return { split, direction, ratio, first: false, beside: node.first.id }
  return spotOf(node.first, target) ?? spotOf(node.second, target)
}

/** Undoes `removePane`. When what it shared its split with is gone, it goes beside everything. */
export function putBack(node: LayoutNode, spot: Spot, pane: string): LayoutNode {
  const { split: id, direction, ratio } = spot
  const visit = (current: LayoutNode): LayoutNode => {
    if (current.id === spot.beside) {
      const added: PaneNode = { type: "pane", id: pane }
      const [first, second] = spot.first ? [added, current] : [current, added]
      return { type: "split", id, direction, ratio, first, second }
    }
    if (current.type === "pane") return current
    const first = visit(current.first)
    const second = first === current.first ? visit(current.second) : current.second
    return first === current.first && second === current.second ? current : { ...current, first, second }
  }
  const next = visit(node)
  return next === node ? putBack(node, { ...spot, beside: node.id }, pane) : next
}

/** The pane beside this one that gets its space, or most of it, when it closes. */
export function heirOf(node: LayoutNode, target: string): string | undefined {
  if (node.type === "pane") return undefined
  const inFirst = paneIds(node.first).includes(target)
  const child = inFirst ? node.first : node.second
  if (child.type === "split") return heirOf(child, target)
  if (child.id !== target) return undefined
  const side = node.direction === "row" ? (inFirst ? "right" : "left") : inFirst ? "down" : "up"
  return neighbour(node, target, side)
}

export function setRatio(node: LayoutNode, split: string, ratio: number): LayoutNode {
  if (node.type === "pane") return node
  if (node.id === split) return { ...node, ratio: clampRatio(ratio) }
  const first = setRatio(node.first, split, ratio)
  const second = first === node.first ? setRatio(node.second, split, ratio) : node.second
  return first === node.first && second === node.second ? node : { ...node, first, second }
}

/** Grows a pane by a share of the tab, or shrinks it, by moving its nearest divider. */
export function growPane(
  node: LayoutNode,
  target: string,
  direction: Direction,
  amount: number,
): LayoutNode {
  let nearest: { split: SplitNode; inFirst: boolean; extent: number } | undefined
  const visit = (current: LayoutNode, extent: number) => {
    if (current.type === "pane") return
    const inFirst = paneIds(current.first).includes(target)
    if (current.direction === direction) {
      nearest = { split: current, inFirst, extent }
      extent *= inFirst ? current.ratio : 1 - current.ratio
    }
    visit(inFirst ? current.first : current.second, extent)
  }
  if (!paneIds(node).includes(target)) return node
  visit(node, 1)
  if (!nearest) return node
  const step = (nearest.inFirst ? amount : -amount) / nearest.extent
  return setRatio(node, nearest.split.id, nearest.split.ratio + step)
}

export type Divider = { split: SplitNode; area: Rect }

export function arrange(node: LayoutNode): { panes: Map<string, Rect>; dividers: Divider[] } {
  const panes = new Map<string, Rect>()
  const dividers: Divider[] = []
  const visit = (current: LayoutNode, area: Rect) => {
    if (current.type === "pane") {
      panes.set(current.id, area)
      return
    }
    dividers.push({ split: current, area })
    const { left, top, width, height } = area
    if (current.direction === "row") {
      const cut = width * current.ratio
      visit(current.first, { left, top, width: cut, height })
      visit(current.second, { left: left + cut, top, width: width - cut, height })
    } else {
      const cut = height * current.ratio
      visit(current.first, { left, top, width, height: cut })
      visit(current.second, { left, top: top + cut, width, height: height - cut })
    }
  }
  visit(node, WHOLE)
  return { panes, dividers }
}

/** The pane next to this one, preferring the one that shares the longest edge. */
export function neighbour(node: LayoutNode, from: string, side: Side): string | undefined {
  const { panes } = arrange(node)
  const own = panes.get(from)
  if (!own) return undefined
  const close = (a: number, b: number) => Math.abs(a - b) < 1e-6
  let best: { id: string; shared: number } | undefined
  for (const [id, other] of panes) {
    const touches = {
      left: close(other.left + other.width, own.left),
      right: close(other.left, own.left + own.width),
      up: close(other.top + other.height, own.top),
      down: close(other.top, own.top + own.height),
    }[side]
    if (!touches) continue
    const shared =
      side === "left" || side === "right"
        ? Math.min(own.top + own.height, other.top + other.height) - Math.max(own.top, other.top)
        : Math.min(own.left + own.width, other.left + other.width) - Math.max(own.left, other.left)
    if (shared > 1e-6 && (!best || shared > best.shared + 1e-6)) best = { id, shared }
  }
  return best?.id
}
