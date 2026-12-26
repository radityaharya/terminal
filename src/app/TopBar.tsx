import { getCurrentWindow } from "@tauri-apps/api/window"
import { ChevronLeft, ChevronRight, Minus, PanelLeft, Plus, Search, Settings2, Square, X } from "lucide-react"
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { type ActionId, ACTIONS } from "@/control/actions"
import { type Tab, tabTitle } from "@/control/store"
import { cn } from "@/lib/utils"
import { useApp, useControl, useKeys } from "./context"
import { KeyHint } from "./KeyHints"
import { keepFocus, RenameField, TabEnd, TabList, useTab } from "./tabs"

export function TopBar() {
  const control = useControl()
  const layout = useApp((state) => state.settings.tabLayout)
  const settingsOpen = useApp((state) => state.view.type === "settings")
  return (
    <header data-tauri-drag-region onMouseDown={keepFocus} className="flex h-bar shrink-0 items-center gap-1 px-2">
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
      <div data-tauri-drag-region className="h-full min-w-7 flex-1" />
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
      <KeyHint action={action} />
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
    <span data-tauri-drag-region className="truncate px-1 text-label">
      {title}
    </span>
  )
}

function TabStrip() {
  const control = useControl()
  const tabs = useApp((state) => state.tabs)
  const strip = useRef<HTMLDivElement>(null)
  /** How many tabs are out of view on each side, or null when all fit. */
  const [hidden, setHidden] = useState<{ before: number; after: number } | null>(null)

  const count = useCallback(() => {
    const element = strip.current
    if (!element) return
    const view = element.getBoundingClientRect()
    let before = 0
    let after = 0
    for (const tab of element.querySelectorAll("[data-tab]")) {
      const { left, right } = tab.getBoundingClientRect()
      if (left < view.left - 1) before++
      else if (right > view.right + 1) after++
    }
    const next = element.scrollWidth > element.clientWidth + 1 ? { before, after } : null
    setHidden((last) => (last?.before === next?.before && last?.after === next?.after ? last : next))
  }, [])
  // Another number of tabs changes what fits.
  useLayoutEffect(count, [count, tabs.length])
  useEffect(() => {
    if (!strip.current) return
    const observer = new ResizeObserver(count)
    observer.observe(strip.current)
    return () => observer.disconnect()
  }, [count])

  const page = (step: number) => {
    const element = strip.current
    element?.scrollBy({ left: step * element.clientWidth * 0.8, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
  }
  return (
    <>
      {hidden && <HiddenTabs count={hidden.before} side="before" onClick={() => page(-1)} />}
      <div ref={strip} onScroll={count} className="min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <TabList axis="x" className="flex items-center gap-1">
          {tabs.map((tab, index) => (
            <StripTab key={tab.id} tab={tab} index={index} />
          ))}
        </TabList>
      </div>
      {hidden && <HiddenTabs count={hidden.after} side="after" onClick={() => page(1)} />}
      <BarButton action="newTab" onClick={() => control.openSwitcher()}>
        <Plus />
      </BarButton>
    </>
  )
}

function HiddenTabs({ count, side, onClick }: { count: number; side: "before" | "after"; onClick(): void }) {
  const label = `${count} more ${count === 1 ? "tab" : "tabs"} on the ${side === "before" ? "left" : "right"}`
  return (
    <Button variant="ghost" size="row" disabled={count === 0} aria-label={label} title={label} onClick={onClick} className="gap-1 px-2 font-mono text-key">
      {side === "before" && <ChevronLeft />}
      <span className="min-w-4 text-center">{count}</span>
      {side === "after" && <ChevronRight />}
    </Button>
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
        "group flex h-8 w-48 min-w-36 shrink items-center rounded-sm pr-1 text-label text-muted-foreground transition-colors hover:bg-hover",
        current && "bg-muted text-foreground hover:bg-muted",
      )}
    >
      {renaming ? (
        <RenameField tab={tab.id} title={title} />
      ) : (
        <button type="button" {...button} className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm px-2 text-left">
          {glyph}
          <span className="truncate">{title}</span>
        </button>
      )}
      <TabEnd tab={tab.id} title={title} index={index} panes={panes} />
    </div>
  )
}

function WindowButtons() {
  const window = getCurrentWindow()
  return (
    <div className="ml-1 flex gap-1">
      <Button variant="ghost" size="icon" aria-label="Minimise" onClick={() => window.minimize()}>
        <Minus />
      </Button>
      <Button variant="ghost" size="icon" aria-label="Maximise or restore" onClick={() => window.toggleMaximize()}>
        <Square />
      </Button>
      <Button variant="ghost" size="icon" aria-label="Close window" onClick={() => window.close()}>
        <X />
      </Button>
    </div>
  )
}
