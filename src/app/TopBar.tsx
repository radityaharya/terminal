import { getCurrentWindow } from "@tauri-apps/api/window"
import { ChevronLeft, ChevronRight, Minus, PanelLeft, Plus, Search, Settings2, Square, X } from "lucide-react"
import { type ReactNode, useCallback, useLayoutEffect, useRef, useState, type WheelEvent } from "react"
import { Button } from "@/components/ui/button"
import { type ActionId, ACTIONS } from "@/control/actions"
import { type Tab, tabTitle } from "@/control/store"
import { cn } from "@/lib/utils"
import { useApp, useControl, useKeys } from "./context"
import { KeyHint } from "./KeyHints"
import { minimise } from "./minimise"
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

const TAB_GAP = 4
const MIN_TAB = 144
/** One notch of a mouse wheel, which moves by one tab. */
const NOTCH = 50

type Overflow = { width: number; before: number; after: number }

/** Once the tabs don't fit, they get the width at which only whole tabs show. */
function TabStrip() {
  const control = useControl()
  const tabs = useApp((state) => state.tabs)
  const activeTab = useApp((state) => state.activeTab)
  const strip = useRef<HTMLDivElement>(null)
  const wheeled = useRef(0)
  const [overflow, setOverflow] = useState<Overflow | null>(null)
  const { length } = tabs

  const measure = useCallback(() => {
    const element = strip.current
    if (!element) return
    const room = element.getBoundingClientRect().width + TAB_GAP
    const fitting = Math.max(1, Math.floor(room / (MIN_TAB + TAB_GAP)))
    const step = room / fitting
    const before = Math.min(Math.round(element.scrollLeft / step), length - fitting)
    const next = length > fitting ? { width: step - TAB_GAP, before, after: length - fitting - before } : null
    setOverflow((last) => (last?.width === next?.width && last?.before === next?.before && last?.after === next?.after ? last : next))
  }, [length])
  useLayoutEffect(() => {
    measure()
    if (!strip.current) return
    const observer = new ResizeObserver(measure)
    observer.observe(strip.current)
    return () => observer.disconnect()
  }, [measure])

  const width = overflow?.width
  useLayoutEffect(() => {
    if (!strip.current || width === undefined) return
    strip.current.scrollLeft = Math.round(strip.current.scrollLeft / (width + TAB_GAP)) * (width + TAB_GAP)
    strip.current.querySelector(`[data-tab="${activeTab}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [width, activeTab])

  const move = (by: number, smooth: boolean) => {
    if (!strip.current || width === undefined) return
    const step = width + TAB_GAP
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches
    strip.current.scrollTo({ left: (Math.round(strip.current.scrollLeft / step) + by) * step, behavior: smooth && !calm ? "smooth" : "auto" })
  }
  const page = overflow ? Math.max(1, length - overflow.before - overflow.after - 1) : 1
  const onWheel = (event: WheelEvent) => {
    wheeled.current += event.deltaX || event.deltaY
    const by = Math.trunc(wheeled.current / NOTCH)
    wheeled.current -= by * NOTCH
    if (by) move(by, false)
  }
  return (
    <>
      {overflow && <HiddenTabs count={overflow.before} side="before" onClick={() => move(-page, true)} />}
      {/* Not overflow-auto: the web view would redraw the window for seconds after each
          scroll, to fade a scrollbar that isn't there. */}
      <div ref={strip} onScroll={measure} onWheel={onWheel} className="min-w-0 overflow-x-hidden">
        <TabList axis="x" className="flex items-center gap-1">
          {tabs.map((tab, index) => (
            <StripTab key={tab.id} tab={tab} index={index} width={width} />
          ))}
        </TabList>
      </div>
      {overflow && <HiddenTabs count={overflow.after} side="after" onClick={() => move(page, true)} />}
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

function StripTab({ tab, index, width }: { tab: Tab; index: number; width?: number }) {
  const { title, current, renaming, panes, glyph, button } = useTab(tab)
  return (
    <div
      data-tab={tab.id}
      style={width === undefined ? undefined : { width, flexShrink: 0 }}
      className={cn(
        "group flex h-8 w-48 min-w-36 shrink items-center rounded-sm pr-1 text-label text-muted-foreground transition-colors hover:bg-hover",
        current && "bg-muted text-foreground inset-ring inset-ring-input hover:bg-muted",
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
      <Button variant="ghost" size="icon" aria-label="Minimise" onClick={() => minimise()}>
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
