import { getCurrentWindow } from "@tauri-apps/api/window"
import { ChevronLeft, ChevronRight, Minimize2, Minus, PanelLeft, Plus, Search, Settings2, Square, X } from "lucide-react"
import { type ReactNode, useCallback, useLayoutEffect, useRef, useState, type WheelEvent } from "react"
import { Button } from "@/components/ui/button"
import { type ActionId, ACTIONS } from "@/control/actions"
import { paneIds } from "@/control/layout"
import { settingsPage, type Tab, tabTitle } from "@/control/store"
import { chosenFor, leastTab, pageOf, TAB_GAP } from "@/control/widths"
import { cn } from "@/lib/utils"
import { useApp, useControl, useKeys } from "./context"
import { KeyHint } from "./KeyHints"
import { minimise } from "./minimise"
import { Resizer, type Taken, useWidth } from "./Resizer"
import { UpdateButton } from "./Update"
import { keepFocus, RenameField, renamingClass, TabEnd, TabList, useNewTabTitle, useTab, useWhenMoved } from "./tabs"

export function TopBar() {
  const control = useControl()
  const layout = useApp((state) => state.settings.tabLayout)
  const settingsOpen = useApp((state) => settingsPage(state) !== null)
  const sidebar = useApp((state) => state.settings.sidebar)
  const toolOpen = useApp((state) => state.tool !== null)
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
      <HiddenPanes />
      <UpdateButton />
      {/* The sidebar has these too, unless it is off or gives way to a tool in a small window. */}
      {(layout === "top" || !sidebar || toolOpen) && (
        <div className={cn("flex gap-1", layout === "left" && sidebar && "min-[1000px]:hidden")}>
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
        </div>
      )}
      <WindowButtons />
    </header>
  )
}

function BarButton({ action, title, pressed, onClick, children }: { action: ActionId; title?: string; pressed?: boolean; onClick(): void; children: ReactNode }) {
  const keys = useKeys(action)
  const { label } = ACTIONS[action]
  return (
    <Button variant="ghost" size="icon" aria-label={label} aria-pressed={pressed} title={title ?? (keys ? `${label} (${keys})` : label)} onClick={onClick} className="relative">
      {children}
      <KeyHint action={action} />
    </Button>
  )
}

/** A maximised pane looks like the only one, so this says that there are more. */
function HiddenPanes() {
  const control = useControl()
  const keys = useKeys("maximizePane")
  const tab = useApp((state) => (settingsPage(state) ? undefined : state.tabs.find((other) => other.id === state.activeTab)))
  if (!tab?.maximized) return null
  const pane = tab.maximized
  const count = paneIds(tab.root).length - 1
  const label = `${count} hidden ${count === 1 ? "pane" : "panes"}`
  return (
    <Button variant="ghost" size="row" title={keys ? `Show all panes (${keys})` : "Show all panes"} onClick={() => control.toggleMaximized(pane)}>
      <Minimize2 />
      {label}
    </Button>
  )
}

function CurrentTitle() {
  const tab = useApp((state) => state.activeTab)
  // The sidebar has the field for the name. It may be off, or hidden behind a tool in a small window.
  const renaming = useApp(
    ({ renaming, settings, tool }) => renaming !== null && renaming === tab && (!settings.sidebar || (tool !== null && matchMedia("(width < 1000px)").matches)),
  )
  const title = useApp((state) => {
    if (settingsPage(state)) return "Settings"
    const tab = state.tabs.find((other) => other.id === state.activeTab)
    return tab ? tabTitle(tab, state) : ""
  })
  if (renaming && tab)
    return (
      <div className={cn("flex h-8 w-56 min-w-0 rounded-sm text-label", renamingClass)}>
        <RenameField tab={tab} title={title} />
      </div>
    )
  return (
    <span data-tauri-drag-region dir="auto" title={title} className="truncate px-1 text-label">
      {title}
    </span>
  )
}

/** One notch of a mouse wheel, which moves by one tab. */
const NOTCH = 50

type Overflow = { width: number; before: number; after: number }

/** Once the tabs don't fit, they get the width at which only whole tabs show. */
function TabStrip() {
  const control = useControl()
  const tabs = useApp((state) => state.tabs)
  const activeTab = useApp((state) => state.activeTab)
  const place = tabs.findIndex((tab) => tab.id === activeTab)
  const strip = useRef<HTMLDivElement>(null)
  const wheeled = useRef(0)
  const [overflow, setOverflow] = useState<Overflow | null>(null)
  const { length } = tabs
  const chosen = useWidth("tabWidth")
  const newTab = useNewTabTitle()

  const measure = useCallback(() => {
    const element = strip.current
    if (!element) return
    // It ends in a gap of its own, so each tab has one.
    const page = pageOf(length, element.getBoundingClientRect().width, chosen)
    const before = page ? Math.min(Math.round(element.scrollLeft / (page.width + TAB_GAP)), length - page.fitting) : 0
    const next = page && { width: page.width, before, after: length - page.fitting - before }
    setOverflow((last) => (last?.width === next?.width && last?.before === next?.before && last?.after === next?.after ? last : next))
  }, [length, chosen])
  useLayoutEffect(() => {
    measure()
    if (!strip.current) return
    const observer = new ResizeObserver(measure)
    observer.observe(strip.current)
    return () => observer.disconnect()
  }, [measure])

  const width = overflow?.width
  const showActive = () => strip.current?.querySelector(`[data-tab="${activeTab}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" })
  useLayoutEffect(() => {
    if (!strip.current || width === undefined) return
    strip.current.scrollLeft = Math.round(strip.current.scrollLeft / (width + TAB_GAP)) * (width + TAB_GAP)
    showActive()
  }, [width, activeTab])
  useWhenMoved(place, showActive)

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
      <div ref={strip} data-strip onScroll={measure} onWheel={onWheel} className="-mr-1 min-w-0 scroll-pr-1 overflow-x-hidden">
        <TabList axis="x" className={cn("flex items-center gap-1 pr-1", overflow && "w-max")}>
          {tabs.map((tab, index) => (
            <StripTab key={tab.id} tab={tab} index={index} width={width} chosen={chosen} />
          ))}
        </TabList>
      </div>
      {overflow && <HiddenTabs count={overflow.after} side="after" onClick={() => move(page, true)} />}
      <BarButton action="newTab" title={newTab} onClick={() => control.openSwitcher()}>
        <Plus />
      </BarButton>
    </>
  )
}

function HiddenTabs({ count, side, onClick }: { count: number; side: "before" | "after"; onClick(): void }) {
  const label = `${count} more ${count === 1 ? "tab" : "tabs"} on the ${side === "before" ? "left" : "right"}`
  return (
    <Button variant="ghost" size="row" disabled={count === 0} aria-label={label} title={label} onClick={onClick} className="min-w-12 gap-1 px-2 tabular-nums text-key">
      {side === "before" && <ChevronLeft />}
      {count > 0 && count}
      {side === "after" && <ChevronRight />}
    </Button>
  )
}

/** The edge follows the pointer, though every tab before it grows as well. */
function takeEdge(handle: HTMLElement, chosen: number, paged: boolean): Taken {
  const tab = (handle.parentElement as HTMLElement).getBoundingClientRect()
  const start = (handle.closest("[data-strip]") as HTMLElement).getBoundingClientRect().left
  const share = Math.max(1, Math.round((tab.right - start) / (tab.width + TAB_GAP)))
  return { shown: tab.width, share, choose: (wanted) => chosenFor(wanted, tab.width, chosen, paged) }
}

/** `width` is set once some tabs are hidden. */
function StripTab({ tab, index, width, chosen }: { tab: Tab; index: number; width?: number; chosen: number }) {
  const { title, current, renaming, panes, glyph, button } = useTab(tab)
  const active = useApp((state) => state.activeTab === tab.id)
  return (
    <div
      data-tab={tab.id}
      style={width === undefined ? { width: chosen, minWidth: leastTab(chosen) } : { width, flexShrink: 0 }}
      className={cn(
        "group relative flex h-8 shrink items-center rounded-sm text-label transition-colors",
        renaming ? renamingClass : current ? "bg-muted text-foreground inset-ring inset-ring-border" : "text-muted-foreground hover:bg-hover",
      )}
    >
      {renaming ? (
        <RenameField tab={tab.id} title={title} glyph={glyph} />
      ) : (
        <button type="button" {...button} className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm px-2 text-left">
          {glyph}
          <span dir="auto" className="truncate">
            {title}
          </span>
        </button>
      )}
      {!renaming && <TabEnd tab={tab.id} title={title} index={index} panes={panes} />}
      <Resizer
        part="tabWidth"
        label="Resize tabs"
        grows="right"
        tabIndex={active ? 0 : -1}
        take={(handle) => takeEdge(handle, chosen, width !== undefined)}
        className="inset-y-0 -right-1"
        line="inset-y-1 left-1.5"
      />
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
