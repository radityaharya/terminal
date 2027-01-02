import { File, KeyRound, Monitor, Server, SquareTerminal, Unplug, X } from "lucide-react"
import { type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Button } from "@/components/ui/button"
import type { ActionId } from "@/control/actions"
import { isFailure } from "@/control/control"
import { arrange, type LayoutNode, paneIds, type TabsBeside, tabsBeside } from "@/control/layout"
import { type Pane, paletteOf, profileOf, settingsPage, type Tab, tabTitle } from "@/control/store"
import type { Direction, Profile, ProfileIcon } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { accentOf, lettersOf } from "./badge"
import { isComposing } from "./composing"
import { useApp, useControl, useKeys } from "./context"
import { KeyHint } from "./KeyHints"
import { type MenuItem, type MenuPoint, PointMenu } from "./PointMenu"

/** What the tab strip and the sidebar share. They only differ in how tabs are laid out. */

const ICONS = { terminal: SquareTerminal, server: Server, key: KeyRound, monitor: Monitor, file: File }

/** Always 20px wide, so names line up. A profile has a badge in its colour, filled where the user is, and a server its letters. */
export function ProfileGlyph({ icon, color, name, here }: { icon: ProfileIcon | "file"; color?: string; /** Of the profile. */ name?: string; here?: boolean }) {
  const accent = useApp((state) => (name ? paletteOf(state).terminal.colors[accentOf(name)] : undefined))
  const Icon = ICONS[icon]
  const fill = color || (icon === "server" ? accent : undefined)
  return (
    <span aria-hidden style={{ "--fill": fill } as CSSProperties} className={cn("grid size-5 shrink-0 place-items-center rounded-xs", fill && (here ? "badge-here" : "badge"))}>
      {icon === "server" && name ? <span className="text-[11px]/none font-semibold">{lettersOf(name)}</span> : <Icon className={fill ? "size-3.5" : "size-4"} />}
    </span>
  )
}

const Dot = ({ label, className }: { label: string; className: string }) => (
  <span role="img" aria-label={label} title={label} className={cn("size-2 shrink-0 rounded-full", className)} />
)

/** What `Status` shows, in words. */
function statusText(panes: Pane[]): string {
  if (panes.some((pane) => pane.state === "ended")) return "Ended"
  if (panes.some((pane) => pane.state === "connecting")) return "Connecting"
  if (panes.some((pane) => pane.attention)) return "New activity"
  const failed = panes.find((pane) => isFailure(pane.lastCode))
  return failed ? `The last command failed with code ${failed.lastCode}` : ""
}

/** The one thing worth knowing about these panes, or nothing. */
export function Status({ panes }: { panes: Pane[] }) {
  if (panes.some((pane) => pane.state === "ended"))
    return (
      <span role="img" aria-label="Ended" title="Ended" className="text-destructive-text">
        <Unplug className="size-3.5" />
      </span>
    )
  if (panes.some((pane) => pane.state === "connecting")) return <Dot label="Connecting" className="border-[1.5px] border-input" />
  if (panes.some((pane) => pane.attention)) return <Dot label="New activity" className="bg-foreground" />
  const failed = panes.find((pane) => isFailure(pane.lastCode))
  if (!failed) return null
  return (
    <span title={statusText(panes)} className="tabular-nums text-key text-destructive-text">
      {failed.lastCode}
    </span>
  )
}

/** How often a tab held past the end of a full list moves on by one. */
const PAST_END_TIME = 250

/** The profile's colour stays on a file pane, as it tells which machine the file is on. */
export const iconOf = (pane: Pane | undefined, profile: Profile | undefined) => (pane?.kind === "file" ? "file" : (profile?.icon ?? "terminal"))

/** Lets tabs be dragged into another order along one axis, and gives them a menu. */
export function TabList({ axis, className, children }: { axis: "x" | "y"; className?: string; children: ReactNode }) {
  const control = useControl()
  const list = useRef<HTMLDivElement>(null)
  const drag = useRef<{ tab: string; from: number; place: number; moving: boolean } | null>(null)
  const [menu, setMenu] = useState<(MenuPoint & { tab: string; pane?: string }) | null>(null)
  const target = useApp((state) => state.tabs.find((tab) => tab.id === menu?.tab && (!menu.pane || paneIds(tab.root).includes(menu.pane))))

  const tabAt = (event: PointerEvent | MouseEvent) =>
    (event.target as HTMLElement).closest<HTMLElement>("[data-tab]")?.dataset.tab
  /** The sidebar lists the panes of a tab below it. */
  const paneAt = (event: MouseEvent) => (event.target as HTMLElement).closest<HTMLElement>("[data-pane]")?.dataset.pane
  const split = (direction: Direction) => {
    if (!target) return
    if (control.store.getState().view.type === "settings") control.showTerminal()
    control.splitPane(menu?.pane ?? target.activePane, direction)
  }
  const tabs = useApp((state) => state.tabs)
  const panes = useApp((state) => state.panes)
  const onScreen = () => control.store.getState().view.type !== "terminal" && control.showTerminal()

  const itemsFor = (tab: Tab, pane?: string): MenuItem[] => {
    const used = panes[pane ?? tab.activePane]
    const close = (label: string, action: ActionId, which: TabsBeside): MenuItem => ({ label, action, disabled: tabsBeside(tabs, which, tab.id).length === 0, run: () => void control.closeTabs(which, tab.id) })
    const again: MenuItem[] = used?.kind === "terminal" && used.state === "ended" ? [{ label: used.server === null ? "Restart" : "Reconnect", action: "restartPane", run: () => void control.restartPane(used.id).then((result) => control.report(result)) }] : []
    const splits: MenuItem[] = [
      { label: "Split right", action: "splitRight", run: () => split("row") },
      { label: "Split down", action: "splitDown", run: () => split("column") },
    ]
    const folder: MenuItem[] = used?.cwd ? [{ label: "Copy folder path", run: () => void control.copyText(used.cwd as string).then((result) => control.report(result)) }] : []
    if (pane)
      return [
        ...again,
        ...splits,
        { label: "Move to a new tab", action: "movePaneToTab", disabled: tab.root.type === "pane", run: () => (onScreen(), control.report(control.movePaneToTab(pane))) },
        ...folder,
        "divider",
        { label: "Close pane", action: "closePane", run: () => void control.closePane(pane) },
      ]
    return [
      { label: "Rename", action: "renameTab", run: () => control.startRenaming(tab.id) },
      { label: "Duplicate", action: "duplicateTab", disabled: paneIds(tab.root).every((id) => panes[id]?.kind === "file"), run: () => (onScreen(), control.report(control.duplicateTab(tab.id))) },
      ...again,
      ...splits,
      ...folder,
      "divider",
      { label: "Close", action: "closeTab", run: () => void control.closeTab(tab.id) },
      close("Close others", "closeOtherTabs", "others"),
      close(axis === "x" ? "Close all to the left" : "Close all above", "closeTabsLeft", "left"),
      close(axis === "x" ? "Close all to the right" : "Close all below", "closeTabsRight", "right"),
      close("Close all", "closeAllTabs", "all"),
      "divider",
      { label: "Reopen closed tab", action: "reopenTab", disabled: !control.canReopen(), run: () => (onScreen(), void control.reopenTab()) },
    ]
  }
  const at = (event: PointerEvent) => (axis === "x" ? event.clientX : event.clientY)
  const pastEnd = useRef<{ step: number; timer: ReturnType<typeof setInterval> } | null>(null)
  const moveOn = (step: number) => {
    if (pastEnd.current?.step === step) return
    clearInterval(pastEnd.current?.timer)
    pastEnd.current = step === 0 ? null : { step, timer: setInterval(() => moveBy(step), PAST_END_TIME) }
  }
  const moveBy = (step: number) => {
    const tab = drag.current?.tab
    const { tabs } = control.store.getState()
    const index = tabs.findIndex((other) => other.id === tab)
    if (!tab || index < 0 || !tabs[index + step]) return
    flushSync(() => control.moveTab(tab, index + step))
    list.current?.querySelector(`[data-tab="${tab}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }
  const stop = () => {
    drag.current = null
    moveOn(0)
  }
  useEffect(() => () => clearInterval(pastEnd.current?.timer), [])

  // Escape puts the dragged tab back, and doesn't reach the program.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { current } = drag
      if (event.key !== "Escape" || !current?.moving) return
      event.preventDefault()
      event.stopImmediatePropagation()
      control.moveTab(current.tab, current.place)
      stop()
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [control])

  const onPointerMove = (event: PointerEvent) => {
    const { current } = drag
    if (!current || !list.current) return
    if (!current.moving) {
      if (Math.abs(at(event) - current.from) < 6) return
      current.moving = true
      list.current.setPointerCapture(event.pointerId)
    }
    const room = (list.current.parentElement as HTMLElement).getBoundingClientRect()
    const [start, end] = axis === "x" ? [room.left, room.right] : [room.top, room.bottom]
    const past = at(event) < start ? -1 : at(event) > end ? 1 : 0
    moveOn(past)
    // Past the end it counts as being at the end, because the tabs further on are hidden.
    const point = Math.min(end, Math.max(start, at(event)))
    const others = [...list.current.querySelectorAll<HTMLElement>("[data-tab]")].filter((item) => item.dataset.tab !== current.tab)
    const index = others.filter((item) => {
      const box = item.getBoundingClientRect()
      return point > (axis === "x" ? box.left + box.width / 2 : box.top + box.height / 2)
    }).length
    if (control.store.getState().tabs[index]?.id !== current.tab) control.moveTab(current.tab, index)
  }

  return (
    <>
      <div
        ref={list}
        className={className}
        onPointerDown={(event) => {
          const tab = tabAt(event)
          const onControl = (event.target as HTMLElement).closest("input, [data-close]")
          if (event.button === 0 && tab && !onControl) drag.current = { tab, from: at(event), place: control.store.getState().tabs.findIndex((other) => other.id === tab), moving: false }
        }}
        onPointerMove={onPointerMove}
        onPointerUp={stop}
        onPointerCancel={stop}
        onAuxClick={(event) => {
          const [tab, pane] = [tabAt(event), paneAt(event)]
          const between = axis === "y" && (event.target as HTMLElement).dataset.tab
          if (event.button !== 1 || !tab || between || (event.target as HTMLElement).closest("input")) return
          void (pane ? control.closePane(pane) : control.closeTab(tab))
        }}
        onContextMenu={(event) => {
          const tab = tabAt(event)
          if (!tab) return
          event.preventDefault()
          setMenu({ x: event.clientX, y: event.clientY, tab, pane: paneAt(event) })
        }}
      >
        {children}
      </div>
      <PointMenu
        point={target ? menu : null}
        onClose={() => setMenu(null)}
        items={target ? itemsFor(target, menu?.pane) : []}
      />
    </>
  )
}

/**
 * Clicking a button around the terminal leaves the focus in the terminal. Otherwise
 * the next Space or Enter would press that button again. Tab still reaches them all.
 */
export function keepFocus(event: MouseEvent) {
  if (!(event.target as HTMLElement).closest("input")) event.preventDefault()
}

/** The button lets you choose, while the keys open a shell at once. */
export function useNewTabTitle() {
  const keys = useKeys("newTab")
  return `Choose what to open in a new tab${keys ? `. ${keys} opens a shell at once.` : ""}`
}

/** A tooltip that repeats a name in full view is only in the way. */
export function titleWhenCut({ currentTarget }: PointerEvent<HTMLElement>) {
  const label = currentTarget.querySelector(".truncate")
  currentTarget.title = label && label.scrollWidth > label.clientWidth ? (label.textContent ?? "") : ""
}

/** Where each pane of a split is, in words. Panes often share a folder, and so a name. */
export function placesOf(root: LayoutNode): Map<string, string> {
  const side = (start: number, size: number, [first, last]: [string, string]) => {
    const [atStart, atEnd] = [start < 1e-6, start + size > 1 - 1e-6]
    if (atStart && atEnd) return ""
    return atStart ? first : atEnd ? last : "middle"
  }
  const words = [...arrange(root).panes].map(([id, { left, top, width, height }]) => {
    const both = new Set([side(top, height, ["top", "bottom"]), side(left, width, ["left", "right"])])
    const place = [...both].filter(Boolean).join(" ")
    return [id, place.charAt(0).toUpperCase() + place.slice(1)] as const
  })
  const seen = new Map<string, number>()
  return new Map(
    words.map(([id, place]) => {
      const number = (seen.get(place) ?? 0) + 1
      seen.set(place, number)
      return [id, words.filter(([, other]) => other === place).length > 1 ? `${place} ${number}` : place]
    }),
  )
}

/** Follows a tab that is moved to another place. When it only shifts because one before it opened or closed, the list stays still. */
export function useWhenMoved(place: number, follow: () => void) {
  const count = useApp((state) => state.tabs.length)
  const before = useRef(count)
  useLayoutEffect(() => {
    const moved = before.current === count
    before.current = count
    if (moved) follow()
  }, [place, count])
}

/** Everything a tab shows and does, for either layout. */
export function useTab(tab: Tab) {
  const control = useControl()
  const title = useApp((state) => tabTitle(tab, state))
  const current = useApp((state) => state.activeTab === tab.id && !settingsPage(state))
  const renaming = useApp((state) => state.renaming === tab.id)
  const panes = useApp((state) => state.panes)
  const profile = useApp((state) => profileOf(state.settings, state.panes[tab.activePane]?.profile ?? null))
  return {
    title,
    current,
    renaming,
    ids: paneIds(tab.root),
    panes: paneIds(tab.root).flatMap((id) => panes[id] ?? []),
    // Changes that aren't saved show beside the icon, in any pane of the tab.
    glyph: (
      <>
        <ProfileGlyph icon={iconOf(panes[tab.activePane], profile)} color={profile?.color} name={profile?.name} here={current} />
        {paneIds(tab.root).some((id) => panes[id]?.files?.open.some((file) => file.unsaved)) && <span role="img" aria-label="Not saved" className="size-2 shrink-0 rounded-full bg-peach" />}
      </>
    ),
    button: {
      // The close button takes the place of the status while the pointer is here.
      onPointerEnter: (event: PointerEvent<HTMLElement>) => {
        titleWhenCut(event)
        const { currentTarget } = event
        currentTarget.title = [currentTarget.title, statusText(paneIds(tab.root).flatMap((id) => panes[id] ?? []))].filter(Boolean).join("\n")
      },
      "aria-current": current || undefined,
      onClick: () => {
        if (control.store.getState().view.type !== "terminal") control.showTerminal()
        control.focusTab(tab.id)
      },
      onDoubleClick: () => control.startRenaming(tab.id),
    },
  }
}

/** The end of a tab: its status, or the close button while hovered, or its key hint. Without any of them the title has the room. */
export function TabEnd({ tab, title, index, panes }: { tab: string; title: string; index: number; panes: Pane[] }) {
  const control = useControl()
  const status = Status({ panes })
  return (
    <span
      className={cn(
        "relative grid h-mini shrink-0 place-items-center",
        status ? "mr-1 w-mini" : "w-0 group-focus-within:mr-1 group-focus-within:w-mini group-hover:mr-1 group-hover:w-mini has-[[data-hint]]:mr-1 has-[[data-hint]]:w-mini",
      )}
    >
      <span className="grid place-items-center group-focus-within:invisible group-hover:invisible">{status}</span>
      <Button
        data-close
        variant="ghost"
        size="mini"
        aria-label={`Close ${title}`}
        className="invisible absolute inset-y-0 right-0 group-focus-within:visible group-hover:visible"
        onClick={() => void control.closeTab(tab)}
      >
        <X />
      </Button>
      {index < 10 && <KeyHint action={`tab${index + 1}` as ActionId} />}
    </span>
  )
}

/** What holds the field looks like one itself, so there is a single border. */
export const renamingClass = "bg-card text-foreground inset-ring inset-ring-ring"

export function RenameField({ tab, title, glyph }: { tab: string; title: string; glyph?: ReactNode }) {
  const control = useControl()
  const finished = useRef(false)
  // The title may change while the field is open.
  const [shown] = useState(title)
  const finish = (name?: string, next?: EventTarget | null) => {
    if (finished.current) return
    finished.current = true
    if (name !== undefined) control.renameTab(tab, name)
    // Another field that was clicked keeps the keyboard. Otherwise the terminal takes it.
    if (next instanceof Element && next.matches("input, textarea")) control.store.setState({ renaming: null })
    else control.startRenaming(null)
  }
  /** A title that was only looked at goes on following the program. */
  const changed = (name: string) => (name === shown ? undefined : name)
  const field = (
    <input
      // The user asked to rename, so typing should go here at once.
      autoFocus
      aria-label="Tab name"
      data-unsaved
      dir="auto"
      defaultValue={shown}
      spellCheck={false}
      onFocus={(event) => event.target.select()}
      onBlur={(event) => finish(changed(event.target.value), event.relatedTarget)}
      onKeyDown={(event) => {
        if (isComposing(event.nativeEvent)) return
        if (event.key === "Enter") finish(changed(event.currentTarget.value))
        if (event.key === "Escape") finish()
      }}
      className="h-full min-w-0 flex-1 bg-transparent outline-none select-text"
    />
  )
  return (
    <div className="flex h-full min-w-0 flex-1 items-center gap-2 px-2">
      {glyph}
      {field}
    </div>
  )
}
