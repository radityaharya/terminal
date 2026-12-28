/** A part of a line that may name a file, with the place in it that was pointed to. */
export type Candidate = { index: number; length: number; path: string; line: number; column: number }

/** Longer rows are mostly data, and names with more spaces than this are rare. */
const LONGEST = 2000
const MOST_WORDS = 8
export const MOST_CANDIDATES = 400

const OPENERS = /^[([{<"'`«“‘=]/
const CLOSERS = /[)\]}>"'`»”’.,;:!?…|*]$/
/** `:9`, `:9:24` and `(9,24)`. */
const PLACE = /(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s?(\d+))?\))$/
/** A name and place with what was found there right after, as `grep -n` prints it. */
const FOUND_AT = /^.*?[^:\s]:\d+(?::\d+)?(?=:)/

/** How many signs can be taken off one end. Names have such signs too, so each step is tried. */
function steps(text: string, sign: RegExp, cut: (text: string) => string): number {
  let count = 0
  while (count < 3 && sign.test(text)) {
    text = cut(text)
    count++
  }
  return count
}

/** Everything in a line that could be a path. Only the files that exist become links. */
export function candidatesIn(text: string): Candidate[] {
  if (text.length > LONGEST) return []
  const words: [start: number, end: number][] = []
  for (const match of text.matchAll(/[^\s=]+/g)) words.push([match.index, match.index + match[0].length])
  const found = new Map<string, Candidate>()
  const add = (index: number, raw: string) => {
    const place = PLACE.exec(raw)
    const path = place ? raw.slice(0, place.index) : raw
    // Options and lone signs are never worth asking about.
    if (!path || path.startsWith("-") || !/[\p{L}\p{N}]/u.test(path) || found.size >= MOST_CANDIDATES) return
    const [line, column] = [place?.[1] ?? place?.[3], place?.[2] ?? place?.[4]].map((number) => Number(number ?? 1))
    found.set(`${index} ${raw.length}`, { index, length: raw.length, path, line, column })
  }
  // Single words first, so that a long row never crowds them out.
  for (let more = 0; more < MOST_WORDS; more++)
    for (let first = 0; first + more < words.length; first++) {
      const last = first + more
      // Names have single spaces; columns of a list have more.
      if (more > 0 && words[last][0] - words[last - 1][1] !== 1) continue
      const whole = text.slice(words[first][0], words[last][1])
      const left = steps(whole, OPENERS, (rest) => rest.slice(1))
      const right = steps(whole, CLOSERS, (rest) => rest.slice(0, -1))
      for (let start = 0; start <= left; start++) {
        for (let end = 0; end <= right; end++) add(words[first][0] + start, whole.slice(start, whole.length - end))
        const before = FOUND_AT.exec(whole.slice(start))
        if (before) add(words[first][0] + start, before[0])
      }
    }
  return [...found.values()]
}

/** The longest names that are there, none over another. */
export function longestOf<Found extends Candidate>(found: Found[]): Found[] {
  const taken: Found[] = []
  for (const one of found.toSorted((a, b) => b.length - a.length || a.index - b.index))
    if (taken.every((other) => one.index + one.length <= other.index || other.index + other.length <= one.index)) taken.push(one)
  return taken
}
