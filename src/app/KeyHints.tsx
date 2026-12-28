import { useMemo } from "react"
import { Kbd, readable } from "@/components/ui/kbd"
import { type Action, ACTIONS, type ActionId, isUseful, KEY_ONLY } from "@/control/actions"
import { actionsByShortcut } from "@/control/shortcuts"
import { isFailure } from "@/control/control"
import { type AppState, paneToAskAbout } from "@/control/store"
import { useApp, useControl } from "./context"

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

/** The next key, laid over the middle of its nearest positioned parent. It takes no space of its own. */
export function KeyHint({ action }: { action: ActionId }) {
  const keys = useNextKeys()?.get(action)
  if (!keys) return null
  return (
    <span
      data-hint={action}
      className="pointer-events-none absolute inset-0 z-10 m-auto grid h-5 w-fit min-w-5 place-items-center rounded-xs bg-primary px-1 font-mono text-key whitespace-nowrap text-primary-foreground"
    >
      {keys.split(" ").map(readable).join(" ")}
    </span>
  )
}

const tabNumber = (action: ActionId) => Number(/^tab(\d+)$/.exec(action)?.[1] ?? 0)

/** Whether the action would do something now. */
export function canRun(action: ActionId, state: AppState): boolean {
  const { group } = ACTIONS[action] as Action
  if (action === "askWhy") return isFailure(state.panes[state.tabs.find((tab) => tab.id === state.activeTab)?.activePane ?? ""]?.lastCode ?? null)
  if (action === "closeTab" || action === "renameTab") return state.tabs.length > 0
  if (tabNumber(action) > 0) return tabNumber(action) <= state.tabs.length
  if (["Panes", "Terminal", "Typing"].includes(group) && !/zoom/i.test(action) && (state.tabs.length === 0 || state.view.type === "settings")) return false
  return KEY_ONLY.includes(action) || isUseful(action, state)
}

/** Actions whose hint already shows on a button. */
function hasButton(action: ActionId, { settings, tabs, tool, asks }: Pick<AppState, "settings" | "tabs" | "tool"> & { asks: boolean }): boolean {
  const number = tabNumber(action)
  if (action === "toggleAi" || action === "toggleDocker" || action === "toggleMonitor") return true
  if (action === "askWhy") return asks
  const left = settings.tabLayout === "left"
  if (left && action === "toggleSidebar") return true
  // In a small window the sidebar gives way to an open tool. The top bar has these two then.
  if (left && (!settings.sidebar || (tool && matchMedia("(width < 1000px)").matches))) return action === "openSwitcher" || action === "openSettings"
  if (number > 0) return number <= tabs.length
  return action === "newTab" || action === "openSwitcher" || action === "openSettings"
}

/** The rest, in a small bar over the bottom of the terminal. */
export function KeyHintBar() {
  const control = useControl()
  const pressed = useApp((state) => state.pressed)
  const settings = useApp((state) => state.settings)
  const tabs = useApp((state) => state.tabs)
  const tool = useApp((state) => state.tool)
  const asks = useApp((state) => paneToAskAbout(state) !== null)
  const next = useNextKeys()
  if (!pressed || !next) return null
  const rest = [...next].filter(([action]) => canRun(action, control.store.getState()) && !hasButton(action, { settings, tabs, tool, asks }))
  return (
    <div role="status" className="pointer-events-none absolute inset-x-4 bottom-4 z-30 flex justify-center">
      <div className="flex max-h-[70vh] max-w-full flex-wrap items-center gap-x-4 gap-y-2 overflow-hidden rounded-xl bg-card px-4 py-3 text-ui shadow-float">
        <Kbd keys={pressed.join(" ")} />
        {rest.map(([action, keys]) => (
          <span key={action} className="flex items-center gap-2 whitespace-nowrap">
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
