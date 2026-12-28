export type DiffLine = { type: "same" | "removed" | "added"; text: string } | { type: "gap" }

/** Beyond this many pairs of changed lines, they aren't matched with each other. */
const MOST = 4_000_000
const AROUND = 3

/** Direction and invisible marks can make text read as something it isn't. */
export const visible = (text: string) =>
  text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, (char) => `⟨U+${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}⟩`)

const linesOf = (text: string) => (text === "" ? [] : text.replace(/\n$/, "").split("\n"))

/** Longest common lines of two short lists, as what goes and what comes. */
function changed(before: string[], after: string[]): DiffLine[] {
  const removed = before.map((text): DiffLine => ({ type: "removed", text }))
  const added = after.map((text): DiffLine => ({ type: "added", text }))
  if (before.length * after.length > MOST) return [...removed, ...added]
  const width = after.length + 1
  const common = new Int32Array((before.length + 1) * width)
  for (let a = before.length - 1; a >= 0; a--)
    for (let b = after.length - 1; b >= 0; b--)
      common[a * width + b] = before[a] === after[b] ? common[(a + 1) * width + b + 1] + 1 : Math.max(common[(a + 1) * width + b], common[a * width + b + 1])
  const lines: DiffLine[] = []
  let a = 0
  let b = 0
  while (a < before.length || b < after.length) {
    if (a < before.length && b < after.length && before[a] === after[b]) {
      lines.push({ type: "same", text: before[a] })
      a++
      b++
    } else if (a < before.length && (b === after.length || common[(a + 1) * width + b] >= common[a * width + b + 1])) lines.push(removed[a++])
    else lines.push(added[b++])
  }
  return lines
}

/** The first line that differs, counted from 1, as the text is now. */
export function firstChange(before: string, after: string): number {
  const old = linesOf(before)
  const now = linesOf(after)
  let same = 0
  while (same < old.length && same < now.length && old[same] === now[same]) same++
  return Math.min(same, Math.max(0, now.length - 1)) + 1
}

/** The changed lines with a few around them. */
export function diffLines(before: string, after: string): { lines: DiffLine[]; added: number; removed: number } {
  const old = linesOf(before)
  const now = linesOf(after)
  let start = 0
  while (start < old.length && start < now.length && old[start] === now[start]) start++
  let end = 0
  while (end < old.length - start && end < now.length - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end++
  const same = (text: string): DiffLine => ({ type: "same", text })
  const all = [...old.slice(0, start).map(same), ...changed(old.slice(start, old.length - end), now.slice(start, now.length - end)), ...old.slice(old.length - end).map(same)]
  const near = new Uint8Array(all.length)
  all.forEach((line, at) => {
    if (line.type !== "same") near.fill(1, Math.max(0, at - AROUND), at + AROUND + 1)
  })
  const lines: DiffLine[] = []
  all.forEach((line, at) => {
    if (near[at]) lines.push(line)
    else if (lines.length > 0 && lines.at(-1)!.type !== "gap") lines.push({ type: "gap" })
  })
  if (lines.at(-1)?.type === "gap") lines.pop()
  return { lines, added: all.filter((line) => line.type === "added").length, removed: all.filter((line) => line.type === "removed").length }
}
