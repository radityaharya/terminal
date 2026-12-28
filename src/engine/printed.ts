/** What the watching needs of a terminal. */
export type Screen = {
  write(data: Uint8Array): void
  /** The cursor's column, 0 at the start of a line. */
  column(): number
  /** The lines from well above the cursor down to it, wrapped ones joined. With `last` the cursor's own line too. */
  lines(last: boolean): string[]
}

const MARK = [0x1b, 0x5d, 0x31, 0x33, 0x33, 0x3b] // ESC ] 133 ;
const START = 0x43
const END = 0x44
const MOST = 60
/** Moves up or to a place, clearing the screen and the other screen: what is above the cursor then isn't what was printed. */
const REDRAWN = /\x1b(?:\[[0-9;]*[AFHfdJ]|\[\?(?:47|104[79])h|M)/

/**
 * Follows one command by the marks of its shell and tells what it printed itself, without the line it was
 * typed at or the next prompt. Null where that can't be told: no marks, or a screen that was drawn over.
 */
export function watchPrinted() {
  let started = false
  let over = false
  let newlines = 0
  let redrawn = false
  let printed: string | null = null
  const decoder = new TextDecoder()
  let matched = 0
  let tail = ""

  const count = (part: Uint8Array) => {
    for (let at = part.indexOf(10); at >= 0; at = part.indexOf(10, at + 1)) newlines++
    const text = tail + decoder.decode(part)
    redrawn ||= REDRAWN.test(text)
    tail = text.slice(-16)
  }

  const take = (screen: Screen) => {
    if (redrawn) return null
    const unended = screen.column() > 0
    const keep = Math.min(MOST, newlines + (unended ? 1 : 0))
    return keep ? screen.lines(unended).slice(-keep).join("\n").trimEnd() : ""
  }

  return {
    /** What it has printed, so far if it is still on. */
    read: (screen: Screen) => (over ? printed : started ? take(screen) : null),
    /** Whether the command it follows is still on. */
    busy: () => started && !over,
    write(data: Uint8Array, screen: Screen) {
      let from = 0
      for (let at = 0; !over && at < data.length; at++) {
        if (matched === MARK.length) {
          matched = 0
          const kind = data[at]
          if (kind !== (started ? END : START)) continue
          // Up to here the mark isn't complete, so the screen stands as it did before it.
          const part = data.subarray(from, at + 1)
          from = at + 1
          screen.write(part)
          if (!started) started = true
          else {
            count(part)
            over = true
            printed = take(screen)
          }
        } else if (data[at] === MARK[matched]) matched++
        else {
          matched = data[at] === MARK[0] ? 1 : 0
          if (!matched) {
            const next = data.indexOf(MARK[0], at)
            at = (next < 0 ? data.length : next) - 1
          }
        }
      }
      const rest = data.subarray(from)
      screen.write(rest)
      if (started && !over) count(rest)
    },
  }
}
