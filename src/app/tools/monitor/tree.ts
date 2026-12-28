import type { UsageRow } from "../monitor"

export type Column = "name" | "user" | "pid" | "cpu" | "memory"
export type Order = { by: Column; reversed: boolean }
export const BY_CPU: Order = { by: "cpu", reversed: false }

/** A click on the column sorted by turns it round. */
export const clicked = (order: Order, by: Column): Order => ({ by, reversed: order.by === by && !order.reversed })
/** Figures start with the largest, words and numbers that only name something with the smallest. */
export const descends = ({ by, reversed }: Order) => (by === "cpu" || by === "memory") !== reversed

/** `open` is there for a row with others below it in the tree. A `gone` one has ended and only keeps its place. */
export type Shown = UsageRow & { depth: number; open?: boolean; gone?: boolean }

/** What a row shows besides its name, which is searched too, and whose it is. */
export type Known = { more?(row: UsageRow): string[]; user?(row: UsageRow): string }

function compare(order: Order, { user }: Known) {
  const sign = descends(order) ? -1 : 1
  const { by } = order
  return (a: UsageRow, b: UsageRow) => {
    // Users are read a few at a time, and those not yet known come last either way.
    const unknown = by === "user" ? Number(!user?.(a)) - Number(!user?.(b)) : 0
    const first =
      by === "name" ? a.name.localeCompare(b.name)
      : by === "user" ? (user?.(a) ?? "").localeCompare(user?.(b) ?? "")
      : by === "pid" ? (a.process?.pid ?? 0) - (b.process?.pid ?? 0)
      : a[by] - b[by]
    return unknown || sign * first || b.cpu - a.cpu || b.memory - a.memory || a.key.localeCompare(b.key)
  }
}

function matcher(query: string, { more }: Known) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return null
  return (row: UsageRow) => {
    const texts = [row.name, ...(more?.(row) ?? [])].map((text) => text.toLowerCase())
    return words.every((word) => String(row.process?.pid) === word || texts.some((text) => text.includes(word)))
  }
}

export function listed(rows: UsageRow[], order: Order, query: string, known: Known = {}): Shown[] {
  const matches = matcher(query, known)
  return (matches ? rows.filter(matches) : [...rows]).sort(compare(order, known)).map((row) => ({ ...row, depth: 0 }))
}

/**
 * Each process below the one that started it, sorted among its siblings. A closed one stands for all below it. While
 * searching, the matches show with everything above them, whatever is closed.
 */
export function branched(rows: UsageRow[], order: Order, query: string, closed: ReadonlySet<string>, known: Known = {}): Shown[] {
  const byPid = new Map(rows.map((row) => [row.process?.pid, row]))
  const children = new Map<UsageRow | null, UsageRow[]>()
  for (const row of rows) {
    const above = byPid.get(row.process?.parent)
    const parent = above && above !== row ? above : null
    const siblings = children.get(parent)
    if (siblings) siblings.push(row)
    else children.set(parent, [row])
  }
  // Every row after its parent. What a server made to run in a circle hangs from nothing, and starts a tree of its own.
  const downwards: UsageRow[] = []
  const reached = new Set<UsageRow>()
  const reach = (root: UsageRow) => {
    const stack = [root]
    reached.add(root)
    for (let row = stack.pop(); row; row = stack.pop()) {
      downwards.push(row)
      for (const child of children.get(row) ?? []) {
        if (reached.has(child)) continue
        reached.add(child)
        stack.push(child)
      }
    }
  }
  const roots = [...(children.get(null) ?? [])]
  roots.forEach(reach)
  for (const row of rows) {
    if (reached.has(row)) continue
    roots.push(row)
    reach(row)
  }

  const matches = matcher(query, known)
  const sums = new Map<UsageRow, { cpu: number; memory: number }>()
  const wanted = new Set<UsageRow>()
  const below = new Map<UsageRow, UsageRow[]>()
  const placed = new Set(roots)
  for (const row of downwards) {
    const own = (children.get(row) ?? []).filter((child) => !placed.has(child))
    own.forEach((child) => placed.add(child))
    below.set(row, own)
  }
  for (let index = downwards.length - 1; index >= 0; index--) {
    const row = downwards[index]
    const sum = { cpu: row.cpu, memory: row.memory }
    let found = !matches || matches(row)
    for (const child of below.get(row)!) {
      const of = sums.get(child)!
      sum.cpu += of.cpu
      sum.memory += of.memory
      found ||= wanted.has(child)
    }
    sums.set(row, sum)
    if (found) wanted.add(row)
  }

  const shownAs = (row: UsageRow, depth: number): Shown => {
    const own = below.get(row)!.some((child) => wanted.has(child))
    if (!own) return { ...row, depth }
    const open = matches !== null || !closed.has(row.key)
    return { ...row, ...(open ? {} : sums.get(row)), depth, open }
  }
  const sorted = (of: UsageRow[], depth: number) => of.filter((row) => wanted.has(row)).map((row) => shownAs(row, depth)).sort(compare(order, known)).reverse()
  const result: Shown[] = []
  const stack = sorted(roots, 0)
  const source = new Map(rows.map((row) => [row.key, row]))
  for (let row = stack.pop(); row; row = stack.pop()) {
    result.push(row)
    if (row.open) stack.push(...sorted(below.get(source.get(row.key)!)!, row.depth + 1))
  }
  return result
}

/**
 * The rows as they were, with what is new in them, so that nothing moves away under a click: one that has ended keeps
 * its place, and new ones come last. Those of a branch that was just `opened` come below it.
 */
export function held(last: Shown[], fresh: Shown[], running: ReadonlySet<string>, opened: string | null): Shown[] {
  const now = new Map(fresh.map((row) => [row.key, row]))
  // One that runs and isn't among them is in a branch that was closed.
  const result = last.flatMap((row) => now.get(row.key) ?? (running.has(row.key) ? [] : [{ ...row, open: undefined, gone: true }]))
  const have = new Set(result.map(({ key }) => key))
  const added = fresh.filter(({ key }) => !have.has(key))
  const at = opened === null ? -1 : result.findIndex(({ key }) => key === opened)
  result.splice(at < 0 ? result.length : at + 1, 0, ...added)
  return result
}
