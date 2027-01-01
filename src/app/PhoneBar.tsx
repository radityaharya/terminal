import { ChevronDown, EllipsisVertical } from "lucide-react"
import { useState, useSyncExternalStore } from "react"
import { Button } from "@/components/ui/button"
import { profileOf, tabTitle } from "@/control/store"
import { useApp, useControl } from "./context"
import { PhoneMenu } from "./phone/Menu"
import { iconOf, keepFocus, ProfileGlyph } from "./tabs"

/** A phone held sideways has too few rows to spend one on a bar of its own. */
const SIDEWAYS = "(orientation: landscape) and (min-width: 600px) and (max-height: 500px)"

export const useSideways = () =>
  useSyncExternalStore(
    (changed) => {
      const media = matchMedia(SIDEWAYS)
      media.addEventListener("change", changed)
      return () => media.removeEventListener("change", changed)
    },
    () => matchMedia(SIDEWAYS).matches,
  )

/** The one row of chrome on a phone: the tab in front, which leads to the others, and a menu. */
export function PhoneBar() {
  const control = useControl()
  const tab = useApp((state) => state.tabs.find((other) => other.id === state.activeTab))
  const place = useApp((state) => `${state.tabs.findIndex((other) => other.id === state.activeTab) + 1}/${state.tabs.length}`)
  const title = useApp((state) => (tab ? tabTitle(tab, state) : "Choose a server"))
  const pane = useApp((state) => (tab ? state.panes[tab.activePane] : undefined))
  const profile = useApp((state) => profileOf(state.settings, pane?.profile ?? null))
  return (
    <header onMouseDown={keepFocus} className="flex h-11 shrink-0 items-center gap-1 pr-1 pl-2">
      <button type="button" aria-label={`Tabs and servers. In front: ${title}`} onClick={() => control.openSwitcher()} className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-sm px-1 text-label active:bg-hover">
        {tab && <ProfileGlyph icon={iconOf(pane, profile)} color={profile?.color} name={profile?.name} here />}
        <span className="truncate">{title}</span>
        {tab && <span className="shrink-0 text-caption text-muted-foreground tabular-nums">{place}</span>}
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </button>
      <MenuButton />
    </header>
  )
}

export function MenuButton() {
  const [menu, setMenu] = useState(false)
  return (
    <>
      <Button variant="ghost" aria-label="Menu" className="size-11 shrink-0 px-0" onMouseDown={keepFocus} onClick={() => setMenu(true)}>
        <EllipsisVertical className="size-5!" />
      </Button>
      {menu && <PhoneMenu onClose={() => setMenu(false)} />}
    </>
  )
}

/** The way to the other tabs where there is no bar. */
export function TabsButton() {
  const control = useControl()
  const count = useApp((state) => state.tabs.length)
  return (
    <Button variant="ghost" aria-label="Tabs and servers" className="size-11 shrink-0 px-0" onMouseDown={keepFocus} onClick={() => control.openSwitcher()}>
      <span className="grid size-6 place-items-center rounded-md border-2 border-current text-caption tabular-nums">{count}</span>
    </Button>
  )
}
