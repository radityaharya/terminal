import type { Settings } from "@/ipc/bindings"
import { ACTION_IDS, type ActionId, keysOf, TWO_STEP_KEYS } from "./actions"

/** A shortcut is one or more key presses separated by spaces: `Ctrl+Shift+T` or `Ctrl+B C`. */
export const SEQUENCE_TIMEOUT = 2000

const NAMES: Record<string, string> = {
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
  Minus: "-",
  Equal: "=",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backquote: "`",
  Space: "Space",
  // WebKitGTK reports Shift+Tab as an unidentified key.
  Tab: "Tab",
  NumpadAdd: "=",
  NumpadSubtract: "-",
}

type KeyPress = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">

/** `Ctrl+Shift+T`, or undefined while only modifiers are held. */
export function shortcutOf(event: KeyPress): string | undefined {
  if (["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(event.key)) return undefined
  // Letters follow the keyboard layout; other keys go by position, whatever Shift makes of them.
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)
  const key = /^[a-z]$/i.test(event.key) ? event.key.toUpperCase() : (digit?.[1] ?? NAMES[event.code] ?? event.key)
  const parts = [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Meta", key]
  return parts.filter(Boolean).join("+")
}

export const isSequence = (keys: string) => keys.includes(" ")

export function actionsByShortcut(settings: Settings): Map<string, ActionId> {
  const actions = new Map<string, ActionId>()
  for (const id of ACTION_IDS) {
    for (const keys of keysOf(id, settings)) if (!actions.has(keys)) actions.set(keys, id)
  }
  return actions
}

export type Step =
  /** Not a shortcut: the key belongs to whatever has focus. */
  | { type: "pass" }
  /** The key was used up; nothing runs now. */
  | { type: "taken" }
  /** With `pass`, the key itself still belongs to whatever has focus. */
  | { type: "run"; actions: ActionId[]; pass?: true }
  /** The first key was pressed twice, so the program should get it once. */
  | { type: "literal"; keys: string }

/**
 * Follows key presses through shortcuts of any length. A key that is both a
 * shortcut and the start of a longer one waits, and runs when nothing follows.
 * Any other start waits for as long as it takes to read what may follow.
 */
export class Sequencer {
  private actions = new Map<string, ActionId>()
  private starts = new Set<string>()
  private pressed: string[] = []
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly events: {
      /** The keys pressed so far, or null when no longer waiting. */
      waiting(keys: string[] | null): void
      /** A waiting single shortcut ran because nothing followed. */
      timedOut(action: ActionId): void
    },
    private readonly timeout = SEQUENCE_TIMEOUT,
  ) {}

  use(settings: Settings) {
    this.actions = actionsByShortcut(settings)
    this.starts.clear()
    for (const keys of this.actions.keys()) {
      const steps = keys.split(" ")
      for (let length = 1; length < steps.length; length++) this.starts.add(steps.slice(0, length).join(" "))
    }
    this.cancel()
  }

  press(key: string): Step {
    const before = this.pressed
    const keys = [...before, key].join(" ")
    if (before.length > 0 && key === "Escape" && !this.actions.has(keys)) {
      this.cancel()
      return { type: "taken" }
    }
    if (this.starts.has(keys)) {
      this.wait([...before, key])
      return { type: "taken" }
    }
    const action = this.actions.get(keys)
    this.cancel()
    if (action) return { type: "run", actions: [action] }
    if (before.length === 0) return { type: "pass" }
    if (before.length === 1 && key === before[0]) return { type: "literal", keys: key }
    // The waiting shortcut was meant after all; the new key starts afresh.
    const held = this.actions.get(before.join(" "))
    if (!held) return { type: "taken" }
    const next = this.press(key)
    if (next.type === "run") return { ...next, actions: [held, ...next.actions] }
    return next.type === "pass" ? { type: "run", actions: [held], pass: true } : { type: "run", actions: [held] }
  }

  cancel() {
    clearTimeout(this.timer)
    if (this.pressed.length === 0) return
    this.pressed = []
    this.events.waiting(null)
  }

  private wait(keys: string[]) {
    clearTimeout(this.timer)
    this.pressed = keys
    this.events.waiting(keys)
    const held = this.actions.get(keys.join(" "))
    if (!held) return
    this.timer = setTimeout(() => {
      this.cancel()
      this.events.timedOut(held)
    }, this.timeout)
  }
}

export type Conflict = { action: ActionId; kind: "same" | "waits" }

/** Other actions this shortcut would block, or make wait for a second key. */
export function conflictsWith(wanted: string, own: ActionId, settings: Settings): Conflict[] {
  const conflicts: Conflict[] = []
  for (const [other, action] of actionsByShortcut(settings)) {
    if (action === own) continue
    if (other === wanted) conflicts.push({ action, kind: "same" })
    else if (other.startsWith(`${wanted} `) || wanted.startsWith(`${other} `)) conflicts.push({ action, kind: "waits" })
  }
  return conflicts
}

/** Adds the usual second keys after a first key the user chose. Keys already in use stay as they are. */
export function withTwoStepKeys(first: string, settings: Settings): Settings["shortcuts"] {
  const taken = actionsByShortcut(settings)
  const shortcuts = { ...settings.shortcuts }
  for (const id of ACTION_IDS) {
    const second = TWO_STEP_KEYS[id]
    const keys = `${first} ${second}`
    if (second && !taken.has(keys)) shortcuts[id] = [...keysOf(id, settings), keys]
  }
  return shortcuts
}
