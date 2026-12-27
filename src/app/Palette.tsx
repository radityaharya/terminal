import { Dialog } from "@base-ui/react/dialog"
import { Import, Plus, Search } from "lucide-react"
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react"
import { Kbd } from "@/components/ui/kbd"
import { ACTION_IDS, ACTIONS, type Action, keysOf, runAction } from "@/control/actions"
import { paneIds } from "@/control/layout"
import { profileOf, tabTitle } from "@/control/store"
import { cn } from "@/lib/utils"
import { useApp, useControl } from "./context"
import { describeTarget, groupProfiles, importFromTabby } from "./profiles"
import { ProfileGlyph } from "./tabs"

type Item = {
  id: string
  group: string
  label: string
  detail?: string
  icon?: ReactNode
  keys?: string
  /** Extra words to match. */
  terms?: string
  /** What the keys do with it, shown while it is the current one. */
  hint?: string
  run(split: boolean): void
}

function filterItems(items: Item[], query: string): Item[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return items
  const matching = items.filter((item) => {
    const text = `${item.label} ${item.group} ${item.detail ?? ""} ${item.terms ?? ""}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
  const rank = (item: Item) => {
    const label = item.label.toLowerCase()
    return label.startsWith(words[0]) ? 0 : label.includes(words[0]) ? 1 : 2
  }
  // Groups stay together, led by the one with the best match.
  const best = new Map<string, number>()
  for (const item of matching) best.set(item.group, Math.min(best.get(item.group) ?? 2, rank(item)))
  const order = [...best.keys()].sort((a, b) => (best.get(a) ?? 0) - (best.get(b) ?? 0))
  return order.flatMap((group) => matching.filter((item) => item.group === group).sort((a, b) => rank(a) - rank(b)))
}

const OPENS = "Enter opens it in a tab, Ctrl Enter in a split"

/** Opens tabs and profiles. */
export function Switcher() {
  const control = useControl()
  const tabs = useApp((state) => state.tabs)
  const panes = useApp((state) => state.panes)
  const settings = useApp((state) => state.settings)
  const tabbyFound = useApp((state) => state.tabbyFound)

  const items = useMemo(() => {
    const open = (profile: string | null) => (split: boolean) => {
      const pane = control.focusedPane()
      control.showTerminal()
      if (split && pane) control.splitPane(pane, "row", { profile })
      else control.openTab({ profile })
    }
    const list: Item[] = [
      { id: "shell", group: "New", label: "New shell", icon: <Plus className="size-4" />, keys: keysOf("newTab", settings)[0], hint: OPENS, run: open(null) },
    ]
    if (tabbyFound && settings.profiles.length === 0)
      list.push({
        id: "import",
        group: "New",
        label: "Import servers and settings from Tabby",
        icon: <Import className="size-4" />,
        hint: "Enter starts the import",
        run: () => void importFromTabby(control),
      })
    for (const [index, tab] of tabs.entries()) {
      const profile = profileOf(settings, panes[tab.activePane]?.profile ?? null)
      const count = paneIds(tab.root).length
      list.push({
        id: tab.id,
        group: "Open",
        label: tabTitle(tab, { panes, settings }),
        detail: count > 1 ? `${count} panes` : undefined,
        icon: <ProfileGlyph icon={profile?.icon ?? "terminal"} color={profile?.color} />,
        keys: index < 10 ? keysOf(`tab${index + 1}` as "tab1", settings)[0] : undefined,
        hint: "Enter goes to the tab",
        run: () => {
          control.showTerminal()
          control.focusTab(tab.id)
        },
      })
    }
    for (const [group, members] of groupProfiles(settings.profiles))
      for (const profile of members)
        list.push({
          id: profile.id,
          group,
          label: profile.name,
          detail: describeTarget(profile),
          icon: <ProfileGlyph icon={profile.icon} color={profile.color} />,
          hint: OPENS,
          run: open(profile.id),
        })
    return list
  }, [control, tabs, panes, settings, tabbyFound])

  return <Palette label="Search tabs and servers" placeholder="Search tabs and servers" items={items} />
}

export function Commands() {
  const control = useControl()
  const settings = useApp((state) => state.settings)
  const tool = useApp((state) => state.tool)
  const defaultTheme = useApp((state) => state.defaultTheme)
  const items = useMemo(
    () => [
      // Copy, or interrupt only means something as a key: without a selection the key goes to the program.
      ...ACTION_IDS.filter((id) => id !== "openCommands" && id !== "copyOrInterrupt" && (id !== "toggleToolSize" || tool !== null) && (id !== "toggleSidebar" || settings.tabLayout === "left")).map((id): Item => {
        const action: Action = ACTIONS[id]
        return {
          id,
          group: action.group,
          label: action.label,
          keys: keysOf(id, settings)[0],
          run: () => {
            control.showTerminal()
            runAction(control, id)
          },
        }
      }),
      ...control.listThemes().map(({ id, name, inUse }): Item => ({
        id: `theme-${id}`,
        group: "Themes",
        label: name,
        detail: inUse ? "In use" : undefined,
        terms: "use switch theme colours",
        run: () => {
          control.showTerminal()
          void control.chooseTheme(id).then((result) => control.report(result))
        },
      })),
    ],
    [control, settings, tool, defaultTheme],
  )
  return <Palette label="Commands" placeholder="Search commands" items={items} />
}

function Palette({ label, placeholder, items }: { label: string; placeholder: string; items: Item[] }) {
  const control = useControl()
  const id = useId()
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const shown = useMemo(() => filterItems(items, query), [items, query])
  const current = Math.min(selected, shown.length - 1)

  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" })
  }, [current, shown])

  const move = (to: number) => setSelected(Math.min(shown.length - 1, Math.max(0, to)))
  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[event.key]
    if (step) move(Math.abs(step) === 1 ? (current + step + shown.length) % Math.max(1, shown.length) : current + step)
    else if (event.key === "Enter" && !event.nativeEvent.isComposing) shown[current]?.run(event.ctrlKey)
    else return
    event.preventDefault()
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && control.showTerminal()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim" />
        <Dialog.Popup
          aria-label={label}
          initialFocus={input}
          finalFocus={false}
          className="fixed top-[12vh] left-1/2 z-40 flex max-h-[76vh] w-140 max-w-[calc(100vw-40px)] -translate-x-1/2 animate-enter flex-col overflow-hidden rounded-2xl bg-card shadow-float outline-none"
        >
          <div className="flex h-bar shrink-0 items-center gap-2 border-b px-5">
            <span className="grid size-5 shrink-0 place-items-center text-muted-foreground">
              <Search className="size-4" />
            </span>
            <input
              ref={input}
              role="combobox"
              aria-expanded
              aria-controls={`${id}-list`}
              aria-activedescendant={shown[current] && `${id}-${current}`}
              aria-label={label}
              placeholder={placeholder}
              spellCheck={false}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setSelected(0)
              }}
              onKeyDown={onKeyDown}
              className="min-w-0 flex-1 bg-transparent text-ui outline-none select-text placeholder:text-muted-foreground"
            />
          </div>
          <div ref={list} id={`${id}-list`} role="listbox" aria-label={label} className="min-h-0 overflow-y-auto p-2">
            {shown.map((item, index) => (
              <div key={item.id} role="presentation">
                {item.group !== shown[index - 1]?.group && item.group !== "New" && (
                  <div className="px-3 pt-3 pb-1 text-caption text-muted-foreground">{item.group}</div>
                )}
                <div
                  id={`${id}-${index}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={index === current}
                  onPointerMove={() => index !== current && setSelected(index)}
                  onClick={(event) => item.run(event.ctrlKey)}
                  onKeyDown={onKeyDown}
                  className={cn("flex h-9 items-center gap-2 rounded-lg px-3 text-ui", index === current && "bg-hover")}
                >
                  {item.icon && <span className="grid size-5 shrink-0 place-items-center text-muted-foreground">{item.icon}</span>}
                  <span className={cn("min-w-0 shrink-0 truncate", item.detail ? "w-[38%]" : "flex-1 shrink")} title={item.label}>
                    {item.label}
                  </span>
                  {item.detail && <span className="min-w-0 flex-1 truncate font-mono text-meta text-muted-foreground">{item.detail}</span>}
                  {item.keys && <Kbd keys={item.keys} />}
                </div>
              </div>
            ))}
            {shown.length === 0 && <p className="px-3 py-5 text-center text-ui text-muted-foreground">Nothing matches “{query}”.</p>}
          </div>
          {shown[current]?.hint && <p className="shrink-0 border-t px-5 py-3 text-caption text-muted-foreground">{shown[current].hint}</p>}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
