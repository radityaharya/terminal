import { cn } from "cn"
import { KeyRound, Monitor, Server, SquareTerminal, X } from "lucide-react"
import { type MouseEvent, type PointerEvent, type ReactNode, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { paneIds } from "@/control/layout"
import { type Pane, profileOf, type Tab, tabTitle } from "@/control/store"
import type { ProfileIcon } from "@/ipc/bindings"
import { useApp, useControl } from "./context"
import { type MenuPoint, PointMenu } from "./PointMenu"

/** What the tab strip and the sidebar share. They only differ in how tabs are laid out. */

const ICONS = { terminal: SquareTerminal, server: Server, key: KeyRound, monitor: Monitor }

export function ProfileGlyph({ icon, color }: { icon: ProfileIcon; color?: string }) {
  const Icon = ICONS[icon]
  if (!color) return <Icon className="size-4 shrink-0" />
  return (
    <span style={{ background: color }} className="grid size-4.5 shrink-0 place-items-center rounded-[5px] text-brand-foreground">
      <Icon className="size-3" />
    </span>
  )
}

const Dot = ({ label, className }: { label: string; className: string }) => (
  <span role="img" aria-label={label} title={label} className={cn("size-[7px] shrink-0 rounded-full", className)} />
)

/** Ctrl+C also ends a command with a code, but nothing went wrong. */
const INTERRUPTED = 130
const commandFailed = (pane: Pane) => pane.lastCode !== null && pane.lastCode !== 0 && pane.lastCode !== INTERRUPTED

/** The one thing worth knowing about these panes, or nothing. */
export function Status({ panes }: { panes: Pane[] }) {
  if (panes.some((pane) => pane.state === "ended")) return <Dot label="Ended" className="bg-peach" />
  if (panes.some((pane) => pane.state === "connecting")) return <Dot label="Connecting" className="border-[1.5px] border-input" />
  if (panes.some((pane) => pane.attention)) return <Dot label="New activity" className="bg-peach" />
  const failed = panes.find(commandFailed)
  if (!failed) return null
  return (
    <span title={`The last command failed with code ${failed.lastCode}`} className="font-mono text-key font-medium text-destructive-text">
      {failed.lastCode}
    </span>
  )
}

/** Lets tabs be dragged into another order along one axis, and gives them a menu. */
export function TabList({ axis, className, children }: { axis: "x" | "y"; className?: string; children: ReactNode }) {
  const control = useControl()
  const list = useRef<HTMLDivElement>(null)
  const drag = useRef<{ tab: string; from: number; moving: boolean } | null>(null)
  const [menu, setMenu] = useState<(MenuPoint & { tab: string }) | null>(null)
  const target = useApp((state) => state.tabs.find((tab) => tab.id === menu?.tab))

  const tabAt = (event: PointerEvent | MouseEvent) =>
    (event.target as HTMLElement).closest<HTMLElement>("[data-tab]")?.dataset.tab
  const at = (event: PointerEvent) => (axis === "x" ? event.clientX : event.clientY)
  const stop = () => {
    drag.current = null
  }

  const onPointerMove = (event: PointerEvent) => {
    const { current } = drag
    if (!current || !list.current) return
    if (!current.moving) {
      if (Math.abs(at(event) - current.from) < 6) return
      current.moving = true
      list.current.setPointerCapture(event.pointerId)
    }
    const others = [...list.current.querySelectorAll<HTMLElement>("[data-tab]")].filter((item) => item.dataset.tab !== current.tab)
    const index = others.filter((item) => {
      const box = item.getBoundingClientRect()
      return at(event) > (axis === "x" ? box.left + box.width / 2 : box.top + box.height / 2)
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
          if (event.button === 0 && tab && !onControl) drag.current = { tab, from: at(event), moving: false }
        }}
        onPointerMove={onPointerMove}
        onPointerUp={stop}
        onPointerCancel={stop}
        onContextMenu={(event) => {
          const tab = tabAt(event)
          if (!tab) return
          event.preventDefault()
          setMenu({ x: event.clientX, y: event.clientY, tab })
        }}
      >
        {children}
      </div>
      <PointMenu
        point={target ? menu : null}
        onClose={() => setMenu(null)}
        items={
          target
            ? [
                { label: "Rename", action: "renameTab", run: () => control.startRenaming(target.id) },
                { label: "Split right", action: "splitRight", run: () => control.splitPane(target.activePane, "row") },
                { label: "Split down", action: "splitDown", run: () => control.splitPane(target.activePane, "column") },
                "divider",
                { label: "Close", action: "closeTab", run: () => void control.closeTab(target.id) },
              ]
            : []
        }
      />
    </>
  )
}

/** Everything a tab shows and does, for either layout. */
export function useTab(tab: Tab) {
  const control = useControl()
  const title = useApp((state) => tabTitle(tab, state))
  const current = useApp((state) => state.activeTab === tab.id && state.view.type !== "settings")
  const renaming = useApp((state) => state.renaming === tab.id)
  const panes = useApp((state) => state.panes)
  const profile = useApp((state) => profileOf(state.settings, state.panes[tab.activePane]?.profile ?? null))
  return {
    title,
    current,
    renaming,
    ids: paneIds(tab.root),
    panes: paneIds(tab.root).flatMap((id) => panes[id] ?? []),
    glyph: <ProfileGlyph icon={profile?.icon ?? "terminal"} color={profile?.color} />,
    button: {
      title,
      "aria-current": current || undefined,
      onClick: () => {
        if (control.store.getState().view.type !== "terminal") control.showTerminal()
        control.focusTab(tab.id)
      },
      onDoubleClick: () => control.startRenaming(tab.id),
      onAuxClick: (event: MouseEvent) => {
        if (event.button === 1) void control.closeTab(tab.id)
      },
    },
  }
}

export function CloseTab({ tab, title, className }: { tab: string; title: string; className?: string }) {
  const control = useControl()
  return (
    <Button
      data-close
      variant="ghost"
      size="small"
      aria-label={`Close ${title}`}
      className={className}
      onClick={() => void control.closeTab(tab)}
    >
      <X />
    </Button>
  )
}

export function RenameField({ tab, title }: { tab: string; title: string }) {
  const control = useControl()
  const finished = useRef(false)
  const finish = (name?: string) => {
    if (finished.current) return
    finished.current = true
    if (name !== undefined) control.renameTab(tab, name)
    control.startRenaming(null)
  }
  return (
    <input
      // The user asked to rename, so typing should go here at once.
      autoFocus
      aria-label="Tab name"
      defaultValue={title}
      spellCheck={false}
      onFocus={(event) => event.target.select()}
      onBlur={(event) => finish(event.target.value === title ? undefined : event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") finish(event.currentTarget.value)
        if (event.key === "Escape") finish()
      }}
      className="mx-1 h-6 min-w-0 flex-1 rounded-xs border border-ring bg-card px-2 text-foreground outline-none ring-3 ring-brand-halo select-text"
    />
  )
}
