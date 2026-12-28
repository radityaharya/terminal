export type Span = { top: number; bottom: number }

const GAP = 8

/**
 * Where a notice of this height goes in the room, so that it covers nothing that is taken. It stays where it is
 * while it can, and is at the top or else the bottom before anywhere between. What is taken first matters most.
 */
export function topOfNotice(height: number, room: Span, taken: Span[], now?: number): number {
  const first = room.top + GAP
  const last = Math.max(first, room.bottom - GAP - height)
  const between = taken.flatMap(({ top, bottom }) => [bottom + GAP, top - GAP - height]).sort((a, b) => a - b)
  const places = [...(now === undefined ? [] : [now]), first, last, ...between].filter((top) => top >= first && top <= last)
  const covered = (top: number) => taken.findIndex((other) => top < other.bottom && top + height > other.top)
  let best = first
  for (const top of places) {
    if (covered(top) < 0) return top
    if (covered(top) > covered(best)) best = top
  }
  return best
}

/** Less than this is no room for a sentence, so a notice may then lie over an open tool as well. */
const NARROW = 240

/** Fields and buttons that a notice must leave free, besides where the user types. */
const TAKEN = "header, search, section[aria-label=Terminal] > [role=status], main > div > [role=status]"

/** Measures the window: over the terminal or the settings, away from the line or field being typed in. */
export function placeOfNotice(height: number, pane: string | undefined, now?: number): { top: number; left: number; width: number } | null {
  const main = document.querySelector("main")
  const sheet = main?.firstElementChild?.getBoundingClientRect()
  if (!main || !sheet) return null
  const whole = main.getBoundingClientRect()
  const room = sheet.width < NARROW ? { left: whole.left, right: whole.right, top: sheet.top, bottom: sheet.bottom } : sheet
  // The terminal keeps its input on the cell of the cursor. A row on each side goes with it, for a line that wraps.
  const typing = pane && main.querySelector(`.terminal-host[data-pane="${CSS.escape(pane)}"] [aria-label="Terminal input"]`)
  const row = typing ? typing.getBoundingClientRect() : null
  const field = document.activeElement?.matches("input, textarea") && !document.activeElement.closest(".terminal-host") ? [document.activeElement.getBoundingClientRect()] : []
  const others = [...main.querySelectorAll(TAKEN)].map((element) => element.getBoundingClientRect())
  const taken = [...field, ...others].filter(({ left, right }) => left < room.right && right > room.left)
  const top = topOfNotice(height, room, [...(row ? [{ top: row.top - row.height, bottom: row.bottom + row.height }] : []), ...taken], now)
  return { top, left: (room.left + room.right) / 2, width: room.right - room.left - 4 * GAP }
}
