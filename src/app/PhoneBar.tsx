import { ChevronDown, EllipsisVertical } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { paneIds } from "@/control/layout"
import { profileOf, settingsPage, tabTitle, type ToolId } from "@/control/store"
import { useApp, useControl } from "./context"
import { type MenuPoint, PointMenu } from "./PointMenu"
import { iconOf, keepFocus, ProfileGlyph } from "./tabs"
import { useZellij } from "./tools/ToolRail"

/** The one row of chrome on a phone: the tab in front, which leads to the others, and a menu. */
export function PhoneBar() {
  const control = useControl()
  const settingsOpen = useApp((state) => settingsPage(state) !== null)
  const tool = useApp((state) => state.tool)
  const tab = useApp((state) => state.tabs.find((other) => other.id === state.activeTab))
  const place = useApp((state) => `${state.tabs.findIndex((other) => other.id === state.activeTab) + 1}/${state.tabs.length}`)
  const title = useApp((state) => (tab ? tabTitle(tab, state) : "Choose a server"))
  const pane = useApp((state) => (tab ? state.panes[tab.activePane] : undefined))
  const profile = useApp((state) => profileOf(state.settings, pane?.profile ?? null))
  const zellij = useZellij()
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const tools: [ToolId, string][] = [["ai", "AI"], ["docker", "Docker"], ["monitor", "Monitor"], ...(zellij ? [["zellij", "Zellij"] as [ToolId, string]] : [])]
  return (
    <header onMouseDown={keepFocus} className="flex h-11 shrink-0 items-center gap-1 pr-1 pl-2">
      <button type="button" aria-label={`Tabs and servers. In front: ${title}`} onClick={() => control.openSwitcher()} className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-sm px-1 text-label active:bg-hover">
        {tab && <ProfileGlyph icon={iconOf(pane, profile)} color={profile?.color} />}
        <span className="truncate">{title}</span>
        {tab && <span className="shrink-0 text-caption text-muted-foreground tabular-nums">{place}</span>}
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
      </button>
      <Button
        variant="ghost"
        aria-label="Menu"
        className="size-11 px-0"
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          setMenu({ x: box.right, y: box.bottom })
        }}
      >
        <EllipsisVertical className="size-5!" />
      </Button>
      <PointMenu
        point={menu}
        align="end"
        onClose={() => setMenu(null)}
        items={[
          ...tools.map(([id, name]) => ({ label: tool === id ? `Close ${name}` : name, run: () => control.toggleTool(id) })),
          "divider",
          { label: "Settings", run: () => (settingsOpen ? control.showTerminal() : control.openSettings()) },
          "divider",
          { label: "Close tab", destructive: true, disabled: !tab || paneIds(tab.root).length === 0, run: () => tab && void control.closeTab(tab.id).then((result) => control.report(result)) },
        ]}
      />
    </header>
  )
}
