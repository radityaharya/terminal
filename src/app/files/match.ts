/** A name as it is matched, lowercased once and not on every letter typed. */
export type Named = { path: string; low: string; name: number; depth: number }

export function named(path: string): Named {
  const low = path.toLowerCase()
  return { path, low, name: low.lastIndexOf("/") + 1, depth: path.split("/").length }
}

const inOrder = (letters: string, text: string) => {
  let at = 0
  for (const letter of letters) {
    at = text.indexOf(letter, at) + 1
    if (at === 0) return false
  }
  return true
}

/** How well it matches, the lower the better, or -1. */
function rankOf({ low, name }: Named, words: string[], letters: string): number {
  if (words.every((word) => low.includes(word))) {
    if (low.startsWith(words[0], name)) return 0
    return words.every((word) => low.indexOf(word, name) >= 0) ? 1 : 2
  }
  return inOrder(letters, low) ? 3 : -1
}

/**
 * The best `most` of those that match, and how many match in all. Every word typed is somewhere in the
 * path, or else its letters are in it in that order. Without any, the near ones come first.
 */
export function matching(all: Named[], query: string, most: number): { shown: string[]; count: number } {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  // A server lists them in no order of its own.
  if (words.length === 0) return { shown: [...all].sort((a, b) => a.depth - b.depth || (a.path < b.path ? -1 : 1)).slice(0, most).map(({ path }) => path), count: all.length }
  const letters = words.join("")
  const ranks: Named[][] = [[], [], [], []]
  for (const each of all) {
    const rank = rankOf(each, words, letters)
    if (rank >= 0) ranks[rank].push(each)
  }
  const shown: string[] = []
  for (const found of ranks) {
    if (shown.length >= most) break
    found.sort((a, b) => a.depth - b.depth || a.path.length - b.path.length || (a.path < b.path ? -1 : 1))
    for (const { path } of found.slice(0, most - shown.length)) shown.push(path)
  }
  return { shown, count: ranks.reduce((sum, found) => sum + found.length, 0) }
}

/** What is typed, when it is a path and maybe a line in it: `src/a.ts:9:24`. */
export function typedPath(query: string): { path: string; line: number; column: number } | null {
  const [, path, line, column] = /^(.*?)(?::(\d+))?(?::(\d+))?$/s.exec(query.trim()) ?? []
  if (!path || !(path.includes("/") || path.startsWith("~"))) return null
  return { path, line: Number(line ?? 1), column: Number(column ?? 1) }
}
