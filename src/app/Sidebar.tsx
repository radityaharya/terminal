import { cn } from "cn"
import { Plus, Search, Settings2 } from "lucide-react"
import { type ReactNode, useMemo } from "react"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import type { ActionId } from "@/control/actions"
import { paneTitle, type Tab } from "@/control/store"
import type { Profile } from "@/ipc/bindings"
import { useApp, useControl, useKeys } from "./context"
import { KeyHint } from "./KeyHints"
import { groupProfiles } from "./profiles"
import { CloseTab, ProfileGlyph, RenameField, Status, TabList, useTab } from "./tabs"

export function Sidebar() {
  const control = useControl()
  const tabs = useApp((state) => state.tabs)
  const profiles = useApp((state) => state.settings.profiles)
  const settingsOpen = useApp((state) => state.view.type === "settings")
  const searchKeys = useKeys("openSwitcher")
  const groups = useMemo(() => groupProfiles(profiles), [profiles])
  return (
    <nav aria-label="Sessions" className="flex w-59 shrink-0 flex-col gap-0.5 p-2">
      <button
        type="button"
        onClick={() => control.openSwitcher()}
        className="relative flex h-9 shrink-0 items-center gap-2 rounded-md border border-input bg-card px-2.5 text-label text-muted-foreground transition-colors hover:text-foreground"
      >
        <Search className="size-3.5" />
        <span className="flex-1 text-left">Search</span>
        {searchKeys && <Kbd keys={searchKeys} />}
        <KeyHint action="openSwitcher" className="right-2.5" />
      </button>
      <div className="-mx-2 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
        <Heading>
          Open
          <Button variant="ghost" size="small" aria-label="New tab" title="New tab" className="relative -mb-1" onClick={() => control.openSwitcher()}>
            <Plus />
            <KeyHint action="newTab" className="right-0" />
          </Button>
        </Heading>
        <TabList axis="y" className="flex flex-col gap-0.5">
          {tabs.map((tab, index) => (
            <TabRow key={tab.id} tab={tab} index={index} />
          ))}
        </TabList>
        {groups.map(([name, members]) => (
          <section key={name} aria-label={name} className="flex flex-col gap-0.5">
            <Heading>{name}</Heading>
            {members.map((profile) => (
              <ProfileRow key={profile.id} profile={profile} />
            ))}
          </section>
        ))}
      </div>
      <button type="button" aria-current={settingsOpen || undefined} onClick={() => control.openSettings()} className={row}>
        <Settings2 className="size-4" />
        Settings
        <KeyHint action="openSettings" className="right-2.5" />
      </button>
    </nav>
  )
}

const row =
  "relative flex h-8.5 w-full shrink-0 items-center gap-2.5 rounded-md px-2.5 text-left text-label text-muted-foreground transition-colors hover:bg-hover hover:text-foreground aria-[current]:bg-muted aria-[current]:font-medium aria-[current]:text-foreground"

const Heading = ({ children }: { children: ReactNode }) => (
  <h2 className="flex h-9 shrink-0 items-end justify-between pr-1 pb-1.5 pl-2.5 text-caption text-muted-foreground">{children}</h2>
)

function ProfileRow({ profile }: { profile: Profile }) {
  const control = useControl()
  return (
    <button type="button" title={profile.name} className={row} onClick={() => control.openTab({ profile: profile.id })}>
      <ProfileGlyph icon={profile.icon} color={profile.color} />
      <span className="truncate">{profile.name}</span>
    </button>
  )
}

function TabRow({ tab, index }: { tab: Tab; index: number }) {
  const { title, current, renaming, ids, panes, glyph, button } = useTab(tab)
  return (
    <div data-tab={tab.id}>
      <div
        className={cn(
          "group relative flex h-8.5 items-center rounded-md pr-1.5 text-label text-muted-foreground transition-colors hover:bg-hover",
          current && "bg-muted font-medium text-foreground hover:bg-muted",
        )}
      >
        {renaming ? (
          <RenameField tab={tab.id} title={title} />
        ) : (
          <button type="button" {...button} className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-md pl-2.5 text-left">
            {glyph}
            <span className="truncate">{title}</span>
          </button>
        )}
        <span className="flex items-center px-1 group-focus-within:hidden group-hover:hidden">{ids.length === 1 && <Status panes={panes} />}</span>
        {index < 10 && <KeyHint action={`tab${index + 1}` as ActionId} className="right-2.5" />}
        {!renaming && <CloseTab tab={tab.id} title={title} className="hidden group-focus-within:inline-flex group-hover:inline-flex" />}
      </div>
      {ids.length > 1 && ids.map((id) => <PaneRow key={id} id={id} current={current && tab.activePane === id} />)}
    </div>
  )
}

function PaneRow({ id, current }: { id: string; current: boolean }) {
  const control = useControl()
  const pane = useApp((state) => state.panes[id])
  const title = useApp((state) => (state.panes[id] ? paneTitle(state.panes[id], state.settings) : ""))
  if (!pane) return null
  return (
    <button
      type="button"
      title={title}
      onClick={() => {
        if (control.store.getState().view.type !== "terminal") control.showTerminal()
        control.focusPane(id)
      }}
      className={cn(
        "flex h-7 w-full items-center gap-2 rounded-md pr-2.5 pl-9.5 text-left font-mono text-caption font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground",
        current && "text-foreground",
      )}
    >
      <span className="flex-1 truncate">{title}</span>
      <Status panes={[pane]} />
    </button>
  )
}
