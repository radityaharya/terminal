import { Pencil, RotateCw, X } from "lucide-react"
import { type MouseEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from "react"
import { Kbd } from "@/components/ui/kbd"
import { arrange, type Divider, type Rect } from "@/control/layout"
import { type Pane, profileOf, routeOf, type Tab } from "@/control/store"
import { leftText } from "@/control/zellij"
import { cn } from "@/lib/utils"
import { useApp, useControl, useKeys } from "./context"
import { FilePane, placeItems } from "./files/FilePane"
import { FindBar } from "./FindBar"
import { FooterButton } from "./FooterButton"
import { SelectionBar } from "./phone/SelectionBar"
import { type MenuPoint, PointMenu } from "./PointMenu"
import { SudoBar } from "./SudoBar"
import { keepFocus } from "./tabs"

const percent = (value: number) => `${value * 100}%`
const place = ({ left, top, width, height }: Rect) => ({
  left: percent(left),
  top: percent(top),
  width: percent(width),
  height: percent(height),
})

/** Only the active tab is mounted, so hidden terminals draw nothing. */
export function Panes({ tab }: { tab: Tab }) {
  const control = useControl()
  const area = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = area.current
    return element ? control.measurePanes(() => ({ width: element.clientWidth, height: element.clientHeight })) : undefined
  }, [control])
  const { panes, dividers } = useMemo(
    () => arrange(tab.maximized ? { type: "pane", id: tab.maximized } : tab.root),
    [tab.root, tab.maximized],
  )
  const active = panes.size > 1 && panes.get(tab.activePane)
  return (
    <div ref={area} className="group/panes relative min-h-0 flex-1">
      {[...panes].map(([id, rect]) => (
        <AnyPane key={id} id={id} rect={rect} dimmed={panes.size > 1 && tab.activePane !== id} />
      ))}
      {dividers.map((divider) => (
        <DividerHandle key={divider.split.id} tab={tab.id} divider={divider} area={area} />
      ))}
      {active && (
        // Quieter while the keyboard is somewhere else, such as in a tool.
        <div style={{ ...place(active), height: undefined }} className="pointer-events-none absolute z-10 px-4">
          <div className="h-0.5 rounded-full bg-input group-focus-within/panes:bg-ring" />
        </div>
      )}
    </div>
  )
}

function DividerHandle({ tab, divider, area }: { tab: string; divider: Divider; area: React.RefObject<HTMLDivElement | null> }) {
  const control = useControl()
  /** How far from the line it was taken, so that it doesn't jump to the pointer. */
  const grip = useRef(0)
  const { split, area: rect } = divider
  const row = split.direction === "row"
  const style = row
    ? { left: percent(rect.left + rect.width * split.ratio), top: percent(rect.top), height: percent(rect.height) }
    : { top: percent(rect.top + rect.height * split.ratio), left: percent(rect.left), width: percent(rect.width) }

  const ratioAt = (event: PointerEvent) => {
    const bounds = (area.current as HTMLDivElement).getBoundingClientRect()
    const at = row ? (event.clientX - bounds.left) / bounds.width : (event.clientY - bounds.top) / bounds.height
    return row ? (at - rect.left) / rect.width : (at - rect.top) / rect.height
  }
  const onPointerMove = (event: PointerEvent) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) control.setSplitRatio(tab, split.id, ratioAt(event) - grip.current)
  }

  return (
    <div
      role="separator"
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-label="Resize panes"
      style={style}
      onMouseDown={keepFocus}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        grip.current = ratioAt(event) - split.ratio
      }}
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

function AnyPane(props: { id: string; rect: Rect; dimmed: boolean }) {
  const file = useApp((state) => state.panes[props.id]?.kind === "file")
  return file ? <FilePane id={props.id} style={place(props.rect)} dimmed={props.dimmed} /> : <PaneView {...props} />
}

function PaneView({ id, rect, dimmed }: { id: string; rect: Rect; dimmed: boolean }) {
  const control = useControl()
  const pane = useApp((state) => state.panes[id])
  const finding = useApp((state) => state.finding === id)
  const tab = useApp((state) => state.tabs.find((other) => other.activePane === id))
  const host = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<MenuPoint | null>(null)

  useEffect(() => (host.current ? control.attach(id, host.current) : undefined), [control, id])

  // Caught before the terminal, which would open the web view's own menu.
  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    // A long press on a phone, which selects. Pasting there would type the clipboard into the shell unasked.
    if (!control.store.getState().localShells) return
    // This one is the program's, which has it already.
    if (control.takesMouse(id) && event.shiftKey) return
    control.focusPane(id)
    if (control.store.getState().settings.rightClick === "menu") setMenu({ x: event.clientX, y: event.clientY })
    else void control.paste(id).then((result) => control.report(result))
  }

  return (
    <section aria-label="Terminal" style={place(rect)} className="@container absolute flex flex-col">
      <div
        onContextMenuCapture={onContextMenu}
        onMouseDown={(event) => {
          // The space around the text belongs to the terminal as well.
          if ((event.target as HTMLElement).closest(".terminal-host")) return
          event.preventDefault()
          control.focusPane(id)
        }}
        className={cn("min-h-0 flex-1 px-4 py-3 transition-opacity in-data-phone:px-2 in-data-phone:py-1", dimmed && "opacity-70")}
      >
        <div ref={host} className="size-full" />
      </div>
      <SelectionBar pane={id} host={host} />
      {finding && <FindBar pane={id} />}
      {pane && <PaneFooter pane={pane} />}
      {pane?.sudo && <SudoBar key={pane.sudo.number} pane={id} sudo={pane.sudo} />}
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
            disabled: !menu || !control.hasSelection(id),
            run: () => void control.copySelection(id).then((result) => control.report(result)),
          },
          { label: "Paste", action: "paste", run: () => void control.paste(id).then((result) => control.report(result)) },
          { label: "Select all", action: "selectAll", run: () => control.selectAll(id) },
          { label: "Find", action: "find", run: () => control.openFind(id) },
          "divider",
          ...placeItems(control, id, tab),
        ]}
      />
    </section>
  )
}

/** The signal of Ctrl+C, which Cancel sends too. */
const INTERRUPT = 2

export function endedText(pane: Pane, remote: boolean, name: string, route: string[]): string {
  if (pane.error) return pane.error
  if (remote && pane.connected) return `The connection to ${name} closed.`
  if (remote && pane.exit?.signal === INTERRUPT) return `Connecting to ${name} was cancelled.`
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
  const connecting = `Connecting to ${pane.hops < route.length ? `${route[pane.hops]}, on the way to ${name}` : name}`
  if (pane.state === "connecting")
    return (
      <div
        role="status"
        onMouseDown={keepFocus}
        className="absolute right-4 bottom-3 flex max-w-[calc(100%-32px)] items-center gap-1 rounded-sm bg-muted py-1 pr-1 pl-3 text-caption text-muted-foreground @max-[12rem]:right-1 @max-[12rem]:bottom-1 @max-[12rem]:max-h-[calc(100%-8px)] @max-[12rem]:max-w-[calc(100%-8px)] @max-[12rem]:flex-wrap @max-[12rem]:overflow-y-auto @max-[12rem]:pt-2 @max-[12rem]:pb-0 @max-[12rem]:pl-2"
      >
        <span className="wrap-anywhere @max-[12rem]:basis-full">{connecting}</span>
        <div className="sticky bottom-0 ml-auto shrink-0 bg-muted @max-[12rem]:pb-1">
          <FooterButton variant="ghost" label="Cancel" icon={X} onClick={() => void control.sendKeys(pane.id, ["Ctrl+C"]).then(() => control.focusPane(pane.id))} />
        </div>
      </div>
    )
  if (pane.state !== "ended") return null
  // Until a server let it in, ssh’s own trouble is what there is to say.
  const session = pane.zellij && (!remote || pane.connected) ? leftText(pane) : null
  const start = session ? session.button : pane.exit === null && pane.error ? (remote ? "Connect" : "Start") : remote ? "Reconnect" : "Restart"
  return (
    <div
      role="status"
      // Its text can be selected. A plain click leaves Enter with the terminal, which starts it again.
      onClick={() => getSelection()?.isCollapsed && control.focusPane(pane.id)}
      className="flex flex-wrap items-center gap-2 overflow-y-auto border-t bg-card py-2 pr-2 pl-4 text-ui @max-[12rem]:px-1 @max-[12rem]:pb-1"
    >
      <span className="size-2 shrink-0 rounded-full bg-peach @max-[12rem]:hidden" />
      <span className="min-w-32 flex-1 wrap-anywhere select-text @max-[12rem]:min-w-0 @max-[12rem]:basis-full @max-[12rem]:px-1">{session?.text ?? endedText(pane, remote, name, route)}</span>
      {/* Its own padding covers the text that scrolls below it, and the margin keeps that out of the line. */}
      <div className="sticky -bottom-2 -mb-2 ml-auto flex max-w-full flex-wrap justify-end gap-2 bg-card pb-2 @max-xs:w-full @max-[12rem]:-bottom-1 @max-[12rem]:-mb-1 @max-[12rem]:gap-1 @max-[12rem]:pb-1 @max-[7.5rem]:[&>button]:size-mini @max-[7.5rem]:[&>button]:rounded-mini @max-[5.5rem]:flex-col @max-[5.5rem]:items-end">
        <FooterButton variant="ghost" label="Close" keys={closeKeys} icon={X} onClick={(event) => (event.stopPropagation(), void control.closePane(pane.id, { force: true }))} />
        {remote && !pane.connected && profile && <FooterButton variant="ghost" label="Edit server" icon={Pencil} onClick={() => control.editProfile(profile.id)} />}
        {start && (
          <FooterButton label={start} keys="Enter" icon={RotateCw} onClick={() => void control.restartPane(pane.id).then(() => control.focusPane(pane.id))}>
            <Kbd keys="Enter" className="text-current [&_kbd]:border-transparent [&_kbd]:bg-transparent [&_kbd]:px-0 @max-xs:hidden" />
          </FooterButton>
        )}
      </div>
    </div>
  )
}
