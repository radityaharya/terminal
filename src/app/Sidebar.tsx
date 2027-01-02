import { Plus, Search, Settings2 } from "lucide-react"
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import type { ActionId } from "@/control/actions"
import { paneTitle, profileOf, settingsPage, type Tab } from "@/control/store"
import type { Direction, Profile } from "@/ipc/bindings"
import { TERMINAL, WIDTHS } from "@/control/widths"
import { cn } from "@/lib/utils"
import { useApp, useControl, useKeys } from "./context"
import { KeyHint } from "./KeyHints"
import { type MenuPoint, PointMenu } from "./PointMenu"
import { groupProfiles } from "./profiles"
import { Resizer, roomFor, useWidth } from "./Resizer"
import { iconOf, keepFocus, placesOf, ProfileGlyph, RenameField, renamingClass, Status, TabEnd, TabList, titleWhenCut, useNewTabTitle, useTab, useWhenMoved } from "./tabs"

/** In a small window it `givesWay` to an open tool, so the terminal keeps a useful width. */
export function Sidebar({ givesWay }: { givesWay: boolean }) {
  const control = useControl()
  const tabs = useApp((state) => state.tabs)
  const profiles = useApp((state) => state.settings.profiles)
  const settingsOpen = useApp((state) => settingsPage(state) !== null)
  const newTab = useNewTabTitle()
  const searchKeys = useKeys("openSwitcher")
  const waiting = useApp((state) => state.pressed !== null)
  const groups = useMemo(() => groupProfiles(profiles), [profiles])
  return (
    <Frame givesWay={givesWay}>
      <button
        type="button"
        onClick={() => control.openSwitcher()}
        className="relative flex h-8 shrink-0 items-center gap-2 rounded-sm border bg-card px-[7px] text-label text-muted-foreground transition-colors hover:text-foreground"
      >
        <span className="grid size-5 place-items-center">
          <Search className="size-4" />
        </span>
        <span className="flex-1 text-left">Search</span>
        {searchKeys && !waiting && <Kbd keys={searchKeys} />}
        <RowHint action="openSwitcher" />
      </button>
      <div className="soft-edges quiet-scrollbar -mx-2 -mb-1 min-h-0 flex-1 overflow-y-scroll pb-2 pl-2 [--below:8px] [--under:var(--panel)]">
        <div className="flex flex-col gap-1">
          <Heading>
            Open
            <Button variant="ghost" size="mini" aria-label="New tab" title={newTab} className="relative" onClick={() => control.openSwitcher()}>
              <Plus />
              <KeyHint action="newTab" />
            </Button>
          </Heading>
          <TabList axis="y" className="flex flex-col gap-1">
            {tabs.map((tab, index) => (
              <TabRow key={tab.id} tab={tab} index={index} />
            ))}
          </TabList>
          {groups.map(([name, members]) => (
            <section key={name} aria-label={name} className="flex flex-col gap-1">
              <Heading>
                <span dir="auto" title={name} className="truncate">
                  {name}
                </span>
              </Heading>
              {members.map((profile) => (
                <ProfileRow key={profile.id} profile={profile} />
              ))}
            </section>
          ))}
        </div>
      </div>
      <div className="-mx-2 border-t px-2 pt-2">
        <button type="button" aria-current={settingsOpen || undefined} onClick={() => (settingsOpen ? control.showTerminal() : control.openSettings())} className={row}>
          <span className="grid size-5 place-items-center">
            <Settings2 className="size-4" />
          </span>
          Settings
          <RowHint action="openSettings" />
        </button>
      </div>
    </Frame>
  )
}

/** On its own, so a drag of its edge draws nothing inside it again. The terminal, and an open tool, keep their least width. */
function Frame({ givesWay, children }: { givesWay: boolean; children: ReactNode }) {
  const width = useWidth("sidebarWidth")
  return (
    <nav
      aria-label="Sessions"
      onMouseDown={keepFocus}
      style={{ width: `clamp(${WIDTHS.sidebarWidth.min}px, ${width}px, 100vw - ${givesWay ? TERMINAL + 48 + WIDTHS.toolWidth.min + 8 : TERMINAL + 48}px)` }}
      className={cn("relative flex shrink-0 flex-col gap-1 p-2", givesWay && "max-[1000px]:hidden")}
    >
      {children}
      <Resizer
        part="sidebarWidth"
        label="Resize the sidebar"
        grows="right"
        take={(handle) => {
          const shown = (handle.parentElement as HTMLElement).getBoundingClientRect().width
          return { shown, room: roomFor(shown, TERMINAL) }
        }}
        // Mostly over the terminal's sheet, as the list's scrollbar is on this side.
        className="top-bar -right-1.5 bottom-2"
        line="inset-y-4 left-0.5"
      />
    </nav>
  )
}

const row =
  "relative flex h-8 w-full shrink-0 items-center gap-2 rounded-sm px-2 text-left text-label text-muted-foreground transition-colors hover:bg-hover hover:text-foreground aria-[current]:bg-muted aria-[current]:text-foreground aria-[current]:inset-ring aria-[current]:inset-ring-border"

const Heading = ({ children }: { children: ReactNode }) => (
  <h2 className="mt-2 flex h-mini shrink-0 items-center justify-between pr-1 pl-2 text-caption font-medium text-muted-foreground">{children}</h2>
)

/** The hint of a whole row sits at its end, in line with the tabs' hints. */
const RowHint = ({ action }: { action: ActionId }) => (
  <span className="pointer-events-none absolute right-1 size-mini">
    <KeyHint action={action} />
  </span>
)

function ProfileRow({ profile }: { profile: Profile }) {
  const control = useControl()
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const pane = useApp((state) => state.tabs.find((tab) => tab.id === state.activeTab)?.activePane)
  const open = (direction?: Direction) => {
    if (control.store.getState().view.type !== "terminal") control.showTerminal()
    if (direction && pane) control.splitPane(pane, direction, { profile: profile.id })
    else control.openTab({ profile: profile.id })
  }
  return (
    <>
      <button
        type="button"
        onPointerEnter={titleWhenCut}
        className={row}
        onClick={() => open()}
        onContextMenu={(event) => {
          event.preventDefault()
          setMenu({ x: event.clientX, y: event.clientY })
        }}
      >
        <ProfileGlyph icon={profile.icon} color={profile.color} name={profile.name} />
        <span dir="auto" className="truncate">
          {profile.name}
        </span>
      </button>
      <PointMenu
        point={menu}
        onClose={() => setMenu(null)}
        items={[
          { label: "Open in a new tab", run: () => open() },
          { label: "Open in a split right", disabled: !pane, run: () => open("row") },
          { label: "Open in a split down", disabled: !pane, run: () => open("column") },
          "divider",
          { label: "Edit", run: () => control.editProfile(profile.id) },
        ]}
      />
    </>
  )
}

/** Tabs are switched and opened by keys too, so the current one comes into view by itself. */
function useInView<T extends HTMLElement>(current: boolean) {
  const row = useRef<T>(null)
  useLayoutEffect(() => {
    if (current) row.current?.scrollIntoView({ block: "nearest" })
  }, [current])
  return row
}

function TabRow({ tab, index }: { tab: Tab; index: number }) {
  const { title, current, renaming, ids, panes, glyph, button } = useTab(tab)
  const inView = useInView<HTMLDivElement>(current)
  useWhenMoved(index, () => current && inView.current?.scrollIntoView({ block: "nearest" }))
  const places = useMemo(() => placesOf(tab.root), [tab.root])
  return (
    <div data-tab={tab.id} className="flex flex-col gap-1">
      <div
        ref={inView}
        className={cn(
          "group flex h-8 items-center rounded-sm text-label transition-colors",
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
        {!renaming && <TabEnd tab={tab.id} title={title} index={index} panes={ids.length === 1 ? panes : []} />}
      </div>
      {ids.length > 1 && ids.map((id) => <PaneRow key={id} id={id} place={places.get(id) ?? ""} tabTitle={title} current={current && tab.activePane === id} />)}
    </div>
  )
}

/** Named by its place, and by its title where that says more than the tab's own. */
function PaneRow({ id, place, tabTitle, current }: { id: string; place: string; tabTitle: string; current: boolean }) {
  const control = useControl()
  const pane = useApp((state) => state.panes[id])
  const title = useApp((state) => (state.panes[id] ? paneTitle(state.panes[id], state.settings) : ""))
  const profile = useApp((state) => profileOf(state.settings, state.panes[id]?.profile ?? null))
  const inView = useInView<HTMLButtonElement>(current)
  if (!pane) return null
  return (
    <button
      ref={inView}
      type="button"
      data-pane={id}
      onPointerEnter={titleWhenCut}
      onClick={() => {
        if (control.store.getState().view.type !== "terminal") control.showTerminal()
        control.focusPane(id)
      }}
      className={cn(
        "flex h-8 w-full items-center gap-2 rounded-sm pr-1 pl-5 text-left text-label text-muted-foreground transition-colors hover:bg-hover hover:text-foreground",
        current && "text-foreground",
      )}
    >
      <ProfileGlyph icon={iconOf(pane, profile)} color={profile?.color} name={profile?.name} here={current} />
      <span className="shrink-0">{place}</span>
      <span dir="auto" className="mr-auto min-w-0 truncate font-normal text-muted-foreground">
        {title !== tabTitle && title}
      </span>
      <span className="grid size-mini place-items-center empty:hidden">
        <Status panes={[pane]} />
      </span>
    </button>
  )
}
