import { cn } from "cn"
import { useMemo } from "react"
import { Kbd, readable } from "@/components/ui/kbd"
import { ACTIONS, type ActionId } from "@/control/actions"
import { actionsByShortcut } from "@/control/shortcuts"
import type { AppState } from "@/control/store"
import { useApp } from "./context"

/** What each action needs next while a sequence waits. */
function useNextKeys(): Map<ActionId, string> | null {
  const pressed = useApp((state) => state.pressed)
  const settings = useApp((state) => state.settings)
  return useMemo(() => {
    if (!pressed) return null
    const start = `${pressed.join(" ")} `
    const next = new Map<ActionId, string>()
    for (const [keys, action] of actionsByShortcut(settings))
      if (keys.startsWith(start) && !next.has(action)) next.set(action, keys.slice(start.length))
    return next
  }, [pressed, settings])
}

/** The next key, laid over the button it triggers. It takes no space of its own. */
export function KeyHint({ action, className }: { action: ActionId; className?: string }) {
  const keys = useNextKeys()?.get(action)
  if (!keys) return null
  return (
    <span
      data-hint={action}
      className={cn(
        "pointer-events-none absolute z-10 grid h-4.5 min-w-4.5 place-items-center rounded-xs bg-primary px-1 font-mono text-key leading-none font-semibold whitespace-nowrap text-primary-foreground",
        className,
      )}
    >
      {keys.split(" ").map(readable).join(" ")}
    </span>
  )
}

const tabNumber = (action: ActionId) => Number(/^tab(\d+)$/.exec(action)?.[1] ?? 0)

/** Actions whose hint already shows on a button. */
function hasButton(action: ActionId, { settings, tabs }: Pick<AppState, "settings" | "tabs">): boolean {
  const number = tabNumber(action)
  const left = settings.tabLayout === "left"
  if (left && action === "toggleSidebar") return true
  if (left && !settings.sidebar) return false
  if (number > 0) return number <= tabs.length
  return action === "newTab" || action === "openSwitcher" || action === "openSettings"
}

/** The rest, in a small bar over the bottom of the terminal. */
export function KeyHintBar() {
  const pressed = useApp((state) => state.pressed)
  const settings = useApp((state) => state.settings)
  const tabs = useApp((state) => state.tabs)
  const next = useNextKeys()
  if (!pressed || !next) return null
  const rest = [...next].filter(([action]) => tabNumber(action) <= tabs.length && !hasButton(action, { settings, tabs }))
  return (
    <div role="status" className="pointer-events-none absolute inset-x-3 bottom-3 z-30 flex justify-center">
      <div className="flex max-h-[70vh] max-w-full flex-wrap items-center gap-x-4 gap-y-2 overflow-hidden rounded-lg bg-card px-4 py-2.5 text-label shadow-float">
        <Kbd keys={pressed.join(" ")} />
        {rest.map(([action, keys]) => (
          <span key={action} className="flex items-center gap-1.5 whitespace-nowrap">
            <Kbd keys={keys} className="[&_kbd]:border-input [&_kbd]:text-foreground" />
            {ACTIONS[action].label}
          </span>
        ))}
        <span className="text-caption text-muted-foreground">
          Esc cancels{pressed.length === 1 && `, ${readable(pressed[0])} again sends it`}
        </span>
      </div>
    </div>
  )
}
