import { Sparkles } from "lucide-react"
import { type MouseEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { arrange, type Divider, type Rect } from "@/control/layout"
import { type Pane, profileOf, routeOf, type Tab } from "@/control/store"
import { cn } from "@/lib/utils"
import { useApp, useControl, useKeys } from "./context"
import { FindBar } from "./FindBar"
import { type MenuPoint, PointMenu } from "./PointMenu"

const percent = (value: number) => `${value * 100}%`
const place = ({ left, top, width, height }: Rect) => ({
  left: percent(left),
  top: percent(top),
  width: percent(width),
  height: percent(height),
})

/** Only the active tab is mounted, so hidden terminals draw nothing. */
export function Panes({ tab }: { tab: Tab }) {
  const area = useRef<HTMLDivElement>(null)
  const { panes, dividers } = useMemo(
    () => arrange(tab.maximized ? { type: "pane", id: tab.maximized } : tab.root),
    [tab.root, tab.maximized],
  )
  return (
    <div ref={area} className="relative min-h-0 flex-1">
      {[...panes].map(([id, rect]) => (
        <PaneView key={id} id={id} rect={rect} dimmed={panes.size > 1 && tab.activePane !== id} />
      ))}
      {dividers.map((divider) => (
        <DividerHandle key={divider.split.id} tab={tab.id} divider={divider} area={area} />
      ))}
    </div>
  )
}

function DividerHandle({ tab, divider, area }: { tab: string; divider: Divider; area: React.RefObject<HTMLDivElement | null> }) {
  const control = useControl()
  const { split, area: rect } = divider
  const row = split.direction === "row"
  const style = row
    ? { left: percent(rect.left + rect.width * split.ratio), top: percent(rect.top), height: percent(rect.height) }
    : { top: percent(rect.top + rect.height * split.ratio), left: percent(rect.left), width: percent(rect.width) }

  const onPointerMove = (event: PointerEvent) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId) || !area.current) return
    const bounds = area.current.getBoundingClientRect()
    const at = row ? (event.clientX - bounds.left) / bounds.width : (event.clientY - bounds.top) / bounds.height
    control.setSplitRatio(tab, split.id, row ? (at - rect.left) / rect.width : (at - rect.top) / rect.height)
  }

  return (
    <div
      role="separator"
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-label="Resize panes"
      aria-valuenow={Math.round(split.ratio * 100)}
      style={style}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={onPointerMove}
      onDoubleClick={() => control.setSplitRatio(tab, split.id, 0.5)}
      className={cn(
        "group absolute z-10 touch-none",
        row ? "-ml-1 w-2 cursor-col-resize" : "-mt-1 h-2 cursor-row-resize",
      )}
    >
      <div
        className={cn(
          "absolute bg-border transition-colors group-hover:bg-input group-active:bg-input",
          row ? "inset-y-0 left-1 w-px" : "inset-x-0 top-1 h-px",
        )}
      />
    </div>
  )
}

function PaneView({ id, rect, dimmed }: { id: string; rect: Rect; dimmed: boolean }) {
  const control = useControl()
  const pane = useApp((state) => state.panes[id])
  const finding = useApp((state) => state.finding === id)
  const host = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<MenuPoint | null>(null)

  useEffect(() => (host.current ? control.attach(id, host.current) : undefined), [control, id])

  // Caught before the terminal, which would open the web view's own menu.
  const onContextMenu = (event: MouseEvent) => {
    if (control.takesMouse(id) && !event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
    control.focusPane(id)
    if (control.store.getState().settings.rightClick === "menu") setMenu({ x: event.clientX, y: event.clientY })
    else void control.paste(id).then((result) => control.report(result))
  }

  const selection = menu ? control.readSelection(id) : undefined
  return (
    <section aria-label="Terminal" style={place(rect)} className="absolute flex flex-col">
      <div
        onContextMenuCapture={onContextMenu}
        className={cn("min-h-0 flex-1 px-4 py-3 transition-opacity", dimmed && "opacity-70")}
      >
        <div ref={host} className="size-full" />
      </div>
      {finding && <FindBar pane={id} />}
      {pane && <PaneFooter pane={pane} />}
      {pane?.justFailed && pane.state === "running" && !finding && <AskWhy pane={id} />}
      <PointMenu
        point={menu}
        onClose={() => {
          setMenu(null)
          control.focusPane(id)
        }}
        items={[
          {
            label: "Copy",
            action: "copy",
            disabled: !selection?.ok || !selection.value,
            run: () => void control.copySelection(id).then((result) => control.report(result)),
          },
          { label: "Paste", action: "paste", run: () => void control.paste(id).then((result) => control.report(result)) },
          { label: "Select all", action: "selectAll", run: () => control.selectAll(id) },
          { label: "Find", action: "find", run: () => control.openFind(id) },
          "divider",
          { label: "Split right", action: "splitRight", run: () => control.splitPane(id, "row") },
          { label: "Split down", action: "splitDown", run: () => control.splitPane(id, "column") },
          "divider",
          { label: "Close", action: "closePane", run: () => void control.closePane(id) },
        ]}
      />
    </section>
  )
}

/** Leaves with the next key press, so it never stays over what someone types. */
function AskWhy({ pane }: { pane: string }) {
  const control = useControl()
  const connected = useApp((state) => state.settings.ai.baseUrl !== "")
  if (!connected) return null
  return (
    <Button variant="outline" size="row" onClick={() => control.askWhy(pane)} className="absolute right-4 bottom-3 bg-card hover:bg-muted">
      <Sparkles />
      Ask why
    </Button>
  )
}

function endedText(pane: Pane, remote: boolean, name: string, route: string[]): string {
  if (pane.error) return pane.error
  if (remote && pane.connected) return `The connection to ${name} closed.`
  // ssh has already printed its reason in the pane.
  if (remote && pane.hops < route.length) return `Couldn’t get through jump host ${pane.hops + 1} of ${route.length}, ${route[pane.hops]}.`
  if (remote && route.length > 0) return `Got through ${route.join(" and ")}, but couldn’t connect to ${name}.`
  if (remote) return `Couldn’t connect to ${name}.`
  if (pane.exit?.signal) return `The program was stopped by signal ${pane.exit.signal}.`
  return `The program ended with code ${pane.exit?.code ?? "unknown"}.`
}

function PaneFooter({ pane }: { pane: Pane }) {
  const control = useControl()
  const profile = useApp((state) => profileOf(state.settings, pane.profile))
  const closeKeys = useKeys("closePane")
  const settings = useApp((state) => state.settings)
  const route = useMemo(() => routeOf(settings, pane.profile), [settings, pane.profile])
  const name = profile?.name ?? "the shell"
  const remote = profile?.target.type === "ssh"
  if (pane.state === "connecting")
    return (
      <p role="status" className="absolute right-4 bottom-3 max-w-[calc(100%-32px)] truncate rounded-sm bg-muted px-3 py-2 text-caption text-muted-foreground">
        Connecting to {pane.hops < route.length ? `${route[pane.hops]}, on the way to ${name}` : name}
      </p>
    )
  if (pane.state !== "ended") return null
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-card py-2 pr-2 pl-4 text-ui">
      <span className="size-2 shrink-0 rounded-full bg-peach" />
      <span className="min-w-32 flex-1 select-text">{endedText(pane, remote, name, route)}</span>
      <Button variant="ghost" size="row" title={closeKeys} onClick={() => void control.closePane(pane.id, { force: true })}>
        Close
      </Button>
      <Button size="row" onClick={() => void control.restartPane(pane.id).then(() => control.focusPane(pane.id))}>
        {remote ? "Reconnect" : "Restart"}
        <Kbd keys="Enter" className="text-current [&_kbd]:border-transparent [&_kbd]:bg-transparent [&_kbd]:px-0" />
      </Button>
    </div>
  )
}
