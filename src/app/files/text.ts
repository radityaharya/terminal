/** A longer line is shown only up to here: one line of megabytes would stall the web view. */
export const LONGEST_LINE = 10_000
/** More matches than this are not counted or marked. */
export const MOST_MATCHES = 5000

export type Match = { line: number; from: number; to: number }

export function linesOf(text: string): { lines: string[]; clipped: boolean; widest: number } {
  let clipped = false
  let widest = 0
  const lines = text.split(/\r\n|\r|\n/).map((line) => {
    const long = line.length > LONGEST_LINE
    if (long) clipped = true
    const shown = long ? `${line.slice(0, LONGEST_LINE)}…` : line
    // A tab takes up to eight places.
    widest = Math.max(widest, shown.length + 7 * (shown.split("\t").length - 1))
    return shown
  })
  // What ends the last line starts no line of its own.
  if (lines.length > 1 && lines.at(-1) === "") lines.pop()
  return { lines, clipped, widest }
}

export function matchesIn(lines: string[], query: string): Match[] {
  const found: Match[] = []
  if (!query) return found
  const pattern = new RegExp(query.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "giu")
  for (let line = 0; line < lines.length && found.length < MOST_MATCHES; line++)
    for (const match of lines[line].matchAll(pattern)) {
      found.push({ line, from: match.index, to: match.index + match[0].length })
      if (found.length === MOST_MATCHES) break
    }
  return found
}

export const sizeText = (bytes: number) =>
  bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
