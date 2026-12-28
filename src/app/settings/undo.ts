import { withTwoStepKeys } from "@/control/shortcuts"
import type { Settings } from "@/ipc/bindings"

type Shortcuts = Settings["shortcuts"]

/** The shortcuts without the change from `before` to `after`. Null once one of the changed actions was changed again, or when nothing had changed. */
export function withoutChange(now: Shortcuts, before: Shortcuts, after: Shortcuts): Shortcuts | null {
  const same = (a: Shortcuts, b: Shortcuts, id: string) => JSON.stringify(a[id]) === JSON.stringify(b[id])
  const changed = Object.keys({ ...before, ...after }).filter((id) => !same(before, after, id))
  if (changed.length === 0 || !changed.every((id) => same(now, after, id))) return null
  const next = { ...now }
  for (const id of changed) {
    if (before[id]) next[id] = before[id]
    else delete next[id]
  }
  return next
}

/** How many shortcuts a first key would add. */
export const countAdded = (first: string, settings: Settings) =>
  Object.entries(withTwoStepKeys(first, settings)).filter(([id, keys]) => keys !== settings.shortcuts[id]).length
