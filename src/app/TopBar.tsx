import { getCurrentWindow } from "@tauri-apps/api/window"
import { cn } from "cn"
import { Minus, PanelLeft, Plus, Search, Settings2, Square, X } from "lucide-react"
import { type ReactNode, useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { type ActionId, ACTIONS } from "@/control/actions"
import { type Tab, tabTitle } from "@/control/store"
import { useApp, useControl, useKeys } from "./context"
import { KeyHint } from "./KeyHints"
import { CloseTab, RenameField, Status, TabList, useTab } from "./tabs"

export function TopBar() {
  const control = useControl()
  const layout = useApp((state) => state.settings.tabLayout)
  const settingsOpen = useApp((state) => state.view.type === "settings")
  return (
    <header data-tauri-drag-region className="flex h-11 shrink-0 items-center gap-1 px-1.5">
      {layout === "top" ? (
        <TabStrip />
      ) : (
        <>
          <BarButton action="toggleSidebar" onClick={() => control.toggleSidebar()}>
            <PanelLeft />
          </BarButton>
          <CurrentTitle />
        </>
      )}
      <div data-tauri-drag-region className="h-full min-w-8 flex-1" />
      {layout === "top" && (
        <>
          <BarButton action="openSwitcher" onClick={() => control.openSwitcher()}>
            <Search />
          </BarButton>
          <BarButton
            action="openSettings"
            pressed={settingsOpen}
            onClick={() => (settingsOpen ? control.showTerminal() : control.openSettings())}
          >
            <Settings2 />
          </BarButton>
        </>
      )}
      <WindowButtons />
    </header>
  )
}

function BarButton({ action, pressed, onClick, children }: { action: ActionId; pressed?: boolean; onClick(): void; children: ReactNode }) {
  const keys = useKeys(action)
  const { label } = ACTIONS[action]
  return (
    <Button variant="ghost" size="icon" aria-label={label} aria-pressed={pressed} title={keys ? `${label} (${keys})` : label} onClick={onClick} className="relative">
      {children}
      <KeyHint action={action} className="-right-0.5 -bottom-1" />
    </Button>
  )
}

function CurrentTitle() {
  const title = useApp((state) => {
    if (state.view.type === "settings") return "Settings"
    const tab = state.tabs.find((other) => other.id === state.activeTab)
    return tab ? tabTitle(tab, state) : ""
  })
  return (
    <span data-tauri-drag-region className="truncate px-1.5 text-label font-medium">
      {title}
    </span>
  )
}

function TabStrip() {
  const control = useControl()
  const tabs = useApp((state) => state.tabs)
  return (
    <>
      <TabList
        axis="x"
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab, index) => (
          <StripTab key={tab.id} tab={tab} index={index} />
        ))}
      </TabList>
      <BarButton action="newTab" onClick={() => control.openSwitcher()}>
        <Plus />
      </BarButton>
    </>
  )
}

function StripTab({ tab, index }: { tab: Tab; index: number }) {
  const { title, current, renaming, panes, glyph, button } = useTab(tab)
  const element = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (current) element.current?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [current])

  return (
    <div
      ref={element}
      data-tab={tab.id}
      className={cn(
        "group relative flex h-8 w-44 min-w-28 shrink items-center rounded-sm pr-1 text-label text-muted-foreground transition-colors hover:bg-hover",
        current && "bg-muted font-medium text-foreground hover:bg-muted",
      )}
    >
      {renaming ? (
        <RenameField tab={tab.id} title={title} />
      ) : (
        <button type="button" {...button} className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm pl-2 text-left">
          {glyph}
          <span className="truncate">{title}</span>
        </button>
      )}
      <span className="flex items-center px-1 group-focus-within:hidden group-hover:hidden">
        <Status panes={panes} />
      </span>
      {index < 10 && <KeyHint action={`tab${index + 1}` as ActionId} className="right-1.5" />}
      {!renaming && <CloseTab tab={tab.id} title={title} className="hidden group-focus-within:inline-flex group-hover:inline-flex" />}
    </div>
  )
}

function WindowButtons() {
  const window = getCurrentWindow()
  return (
    <div className="ml-1 flex">
      <Button variant="ghost" size="icon" aria-label="Minimise" onClick={() => window.minimize()}>
        <Minus />
      </Button>
      <Button variant="ghost" size="icon" aria-label="Maximise or restore" onClick={() => window.toggleMaximize()}>
        <Square className="size-3.5!" />
      </Button>
      <Button variant="ghost" size="icon" aria-label="Close window" onClick={() => window.close()}>
        <X />
      </Button>
    </div>
  )
}
