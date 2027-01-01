import { create } from "zustand"

/** Ctrl and Alt of the on-screen key row, which are held until the next key. */
export const useLatch = create(() => ({ ctrl: false, alt: false }))

export const toggleLatch = (key: "ctrl" | "alt") => useLatch.setState((held) => ({ ...held, [key]: !held[key] }))

/** What the keys send with Ctrl held, beside the letters. */
const CONTROL: Record<string, string> = { " ": "\x00", "/": "\x1f", "-": "\x1f", "?": "\x7f" }
/** An arrow, Home or End, as a terminal sends it in either cursor mode. */
const MOVE = /^\x1b[[O]([ABCDHF])$/

/** The same text with what is held applied to its first key, which lets go of it. */
export function withLatch(text: string): string {
  const { ctrl, alt } = useLatch.getState()
  if ((!ctrl && !alt) || !text) return text
  useLatch.setState({ ctrl: false, alt: false })
  const move = MOVE.exec(text)
  if (move) return `\x1b[1;${1 + (alt ? 2 : 0) + (ctrl ? 4 : 0)}${move[1]}`
  let [first] = text
  const rest = text.slice(first.length)
  if (ctrl) first = CONTROL[first] ?? (/^[a-z@[\\\]^_]$/i.test(first) ? String.fromCharCode(first.toUpperCase().charCodeAt(0) & 0x1f) : first)
  return (alt ? "\x1b" : "") + first + rest
}
