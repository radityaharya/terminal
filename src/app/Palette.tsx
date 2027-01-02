import { Dialog } from "@base-ui/react/dialog"
import { FileSearch, Import, PanelsRightBottom, Plus, Search, X } from "lucide-react"
import { Fragment, type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Kbd } from "@/components/ui/kbd"
import { ACTION_IDS, ACTIONS, type Action, type ActionId, isUseful, keysOf, reasonAgainst, runAction } from "@/control/actions"
import { type Control, isFailure } from "@/control/control"
import { fileName, searchTerms } from "@/control/files"
import { paneIds } from "@/control/layout"
import { paneTitle, profileOf, tabTitle, themesOf } from "@/control/store"
import { onMachine, shownName, useOf } from "@/control/zellij"
import { cn } from "@/lib/utils"
import { useStore } from "zustand"
import { useShallow } from "zustand/react/shallow"
import { isComposing } from "./composing"
import { useApp, useControl } from "./context"
import { useBack } from "./phone/back"
import { Sheet } from "./phone/Sheet"
import { describeTabs, type Findable, filterItems, marksOf, paneSought, placeIn, type Range, tabNote, withLastUsed } from "./filter"
import { hideLoneHeadings } from "./headings"
import { fileSought, whereIs } from "./files/sought"
import { canRun } from "./KeyHints"
import { describeTarget, groupProfiles, importFromTabby } from "./profiles"
import { iconOf, ProfileGlyph } from "./tabs"

type Item = Findable & {
  id: string
  icon?: ReactNode
  keys?: string
  /** What the keys do with it, shown while it is the current one. */
  hint?: string
  /** Why it can’t be chosen now. */
  unavailable?: string
  /** An open tab, which a phone offers to close from its row. */
  close?(): void
  run(split: boolean, query: string): void
  /** What the row shows and does instead, when the search is for something inside it. */
  sought?(query: string): Partial<Item> | undefined
}

const OPENS = "Enter opens it in a tab, Ctrl Enter in a split"
const OPENS_TAB = "Enter opens it in a tab"

/** Opens tabs and profiles. */
export function Switcher() {
  const control = useControl()
  const tabs = useApp((state) => state.tabs)
  const activeTab = useApp((state) => state.activeTab)
  const panes = useApp((state) => state.panes)
  const settings = useApp((state) => state.settings)
  const home = useApp((state) => state.home)
  const tabbyFound = useApp((state) => state.tabbyFound)
  const localShells = useApp((state) => state.localShells)
  const zellij = useStore(control.zellij.store, (state) => state.groups)
  // Sessions come and go outside the app. What was read last is there at once.
  useEffect(() => control.zellij.lookAll(), [control])

  const items = useMemo(() => {
    const open = (profile: string | null) => (split: boolean) => {
      const pane = control.focusedPane()
      control.showTerminal()
      if (split && pane) control.splitPane(pane, "row", { profile })
      else if (profile === null) control.openShell()
      else control.openTab({ profile })
    }
    const opens = tabs.length > 0 ? OPENS : OPENS_TAB
    const list: Item[] = [
      ...(localShells ? [{ id: "shell", group: "New", label: "New shell", icon: <Plus className="size-4" />, keys: keysOf("newTab", settings)[0], hint: opens, run: open(null) }] : []),
    ]
    if (tabs.length > 0)
      list.push({
        id: "file",
        group: "New",
        label: ACTIONS.findFile.label,
        icon: <FileSearch className="size-4" />,
        keys: keysOf("findFile", settings)[0],
        hint: "Enter lists the files here",
        run: () => control.openFileList(),
      })
    if (tabbyFound && settings.profiles.length === 0)
      list.push({
        id: "import",
        group: "New",
        label: "Import servers and settings from Tabby",
        icon: <Import className="size-4" />,
        hint: "Enter starts the import",
        run: () => void importFromTabby(control),
      })
    const described = tabs.map((tab) => ({
      label: tabTitle(tab, { panes, settings }),
      panes: paneIds(tab.root).flatMap((id) => panes[id] ?? []).map((pane) => ({ id: pane.id, title: paneTitle(pane, settings), server: pane.server, cwd: pane.cwd })),
      note: tabNote(
        paneIds(tab.root).flatMap((id) => panes[id] ?? []).map(({ state, commandRunning, lastCode }) => ({ state, commandRunning, failed: isFailure(lastCode) ? lastCode : null })),
        tab.id === activeTab,
      ),
    }))
    const about = describeTabs(described, home)
    for (const [index, tab] of tabs.entries()) {
      const profile = profileOf(settings, panes[tab.activePane]?.profile ?? null)
      const { label, panes: inside } = described[index]
      const files = paneIds(tab.root).flatMap((pane) => (panes[pane]?.files?.open ?? []).map((file) => ({ ...file, pane })))
      list.push({
        id: tab.id,
        group: "Open",
        label,
        ...about[index],
        terms: searchTerms(files),
        icon: <ProfileGlyph icon={iconOf(panes[tab.activePane], profile)} color={profile?.color} name={profile?.name} />,
        keys: index < 10 ? keysOf(`tab${index + 1}` as "tab1", settings)[0] : undefined,
        hint: "Enter goes to the tab",
        close: () => void control.closeTab(tab.id).then((result) => control.report(result)),
        sought: (query) => {
          const file = fileSought(label, files, query)
          return (
            file && {
              label: fileName(file.path),
              detail: whereIs(file, home),
              icon: <ProfileGlyph icon="file" color={profileOf(settings, panes[file.pane]?.profile ?? null)?.color} />,
              hint: "Enter goes to the file",
              run: () => {
                control.showTerminal()
                control.showFile(file.pane, file.id)
              },
            }
          )
        },
        run: (_, query) => {
          const pane = paneSought(label, inside.map((pane) => ({ id: pane.id, title: `${pane.title} ${placeIn(pane, home) ?? ""}` })), tab.activePane, query)
          control.showTerminal()
          if (pane) control.focusPane(pane)
          else control.focusTab(tab.id)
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
          icon: <ProfileGlyph icon={profile.icon} color={profile.color} name={profile.name} />,
          hint: opens,
          run: open(profile.id),
        })
    // Last, so that one that is read while the list is open moves no other row.
    for (const group of zellij)
      for (const session of group.lost ? [] : (group.state?.sessions ?? [])) {
        if (useOf(session.name) !== "all" || !group.state) continue
        const { program } = group.state
        list.push({
          id: `zellij ${group.key} ${session.name}`,
          group: "Zellij sessions",
          label: shownName(session.name),
          detail: `${onMachine(group)}${session.ended ? ", ended" : ""}`,
          icon: <PanelsRightBottom className="size-4" />,
          hint: opens,
          run: (split) => void control.openZellij({ program, name: session.name, create: false, revive: session.ended }, group, split),
        })
      }
    return list
  }, [control, tabs, activeTab, panes, settings, home, tabbyFound, localShells, zellij])

  return <Palette label="Search tabs and servers" placeholder="Search tabs and servers" items={items} />
}

/** Goes to where a command shows what it does: the settings page below stays for those that don't need the terminal, as with their keys. */
function leaveFor(control: Control, id: ActionId) {
  if (["openSettings", "openAbout", "checkUpdates"].includes(id) || id === "openSwitcher" || id === "findFile") return
  // At once, as in `runInView`.
  flushSync(() => ((ACTIONS[id] as Action).group === "App" || /zoom/i.test(id) ? control.closeSearch() : control.showTerminal()))
}

/** What other apps call these. */
const ALSO: Partial<Record<ActionId, string>> = {
  toggleToolFull: "full screen maximise",
  splitRight: "vertical side by side",
  splitDown: "horizontal below",
  maximizePane: "zoom",
  find: "search",
  clear: "scrollback reset",
  restartPane: "retry respawn",
  toggleAi: "assistant chat",
  toggleMonitor: "processes cpu memory",
  toggleDocker: "containers",
  togglePin: "keep stay server follow",
  openSettings: "preferences options configuration",
  checkUpdates: "upgrade new version release",
  openAbout: "version licence license credits report bug",
  findFile: "find search path edit",
  editTheme: "colors colours",
  zoomIn: "bigger larger font size",
  zoomOut: "smaller font size",
  resetZoom: "normal font size",
}

/** The commands last chosen here, the newest first. They last until the app closes. */
let lastUsed: string[] = []
const LAST_USED = 3

export function Commands() {
  const control = useControl()
  const settings = useApp((state) => state.settings)
  const themes = useApp(useShallow(themesOf))
  const items = useMemo(
    () => [
      ...ACTION_IDS.filter((id) => id !== "openCommands" && isUseful(id, control.store.getState()) && canRun(id, control.store.getState())).map((id): Item => {
        const action: Action = ACTIONS[id]
        const unavailable = reasonAgainst(id, control.store.getState())
        return {
          id,
          unavailable,
          hint: unavailable,
          group: action.group,
          label: action.label,
          terms: ALSO[id],
          keys: keysOf(id, settings)[0],
          run: () => {
            leaveFor(control, id)
            runAction(control, id)
          },
        }
      }),
      ...control.listThemes().map(({ id, name, inUse }): Item => ({
        id: `theme-${id}`,
        group: "Themes",
        label: name,
        detail: inUse ? "In use" : undefined,
        terms: "use switch theme colors colours",
        run: () => {
          control.closeSearch()
          void control.chooseTheme(id).then((result) => control.report(result))
        },
      })),
    ],
    [control, settings, themes],
  )
  const [first] = useState(lastUsed)
  const list = useMemo(
    () =>
      withLastUsed(
        items.map((item): Item => ({
          ...item,
          run: (split, query) => {
            lastUsed = [item.id, ...lastUsed.filter((id) => id !== item.id)].slice(0, LAST_USED)
            item.run(split, query)
          },
        })),
        first,
      ),
    [items, first],
  )
  return <Palette label="Commands" placeholder="Search commands" items={list} />
}

type Selected = { id?: string; index: number; byPointer: boolean }
const FIRST: Selected = { index: 0, byPointer: false }

type Origin = { focus: Element | null; tab: string | null }
let origin: Origin = { focus: null, tab: null }

/** What had the keyboard before, and in which tab. Between the search and the commands it stays the same. */
function findOrigin(tab: string | null): Origin {
  const focus = document.activeElement
  if (!focus?.closest("[data-palette]")) origin = { focus, tab }
  return origin
}

/** A text with the letters underlined that the search found. */
function Marked({ text, ranges }: { text: string; ranges: Range[] }) {
  return (
    <>
      {ranges.map(([from, to], index) => (
        <Fragment key={from}>
          {text.slice(ranges[index - 1]?.[1] ?? 0, from)}
          <mark className="bg-transparent underline decoration-muted-foreground underline-offset-2">{text.slice(from, to)}</mark>
        </Fragment>
      ))}
      {text.slice(ranges.at(-1)?.[1] ?? 0)}
    </>
  )
}

function Palette({ label, placeholder, items }: { label: string; placeholder: string; items: Item[] }) {
  const control = useControl()
  const id = useId()
  const [query, setQuery] = useState("")
  /** Kept by its id, as tabs come and go while the list is open. */
  const [selected, setSelected] = useState<Selected>(FIRST)
  const list = useRef<HTMLDivElement>(null)
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const [before] = useState(() => findOrigin(control.store.getState().activeTab))
  const chosen = useRef(false)
  const phone = useApp((state) => !state.localShells)
  useBack(phone, () => control.closeSearch())
  const shown = useMemo(
    () =>
      filterItems(items, query).map((found) => {
        const item = { ...found, ...found.sought?.(query) }
        return { ...item, marks: marksOf(item, query) }
      }),
    [items, query],
  )
  const known = shown.findIndex((item) => item.id === selected.id)
  const current = known < 0 ? Math.min(selected.index, shown.length - 1) : known

  // However it closes without a choice, the keyboard goes back to where it was. The terminal takes it by itself.
  useEffect(() => {
    const field = input.current
    return () =>
      queueMicrotask(() => {
        const { view, activeTab, question } = control.store.getState()
        const { focus, tab } = before
        if ((chosen.current && view.type !== "settings") || field?.isConnected || view.type === "switcher" || view.type === "commands" || view.type === "files" || question || activeTab !== tab) return
        // What opened in the meantime, such as find, keeps it.
        const now = document.activeElement
        if (now && now !== document.body && !now.closest(".terminal-host")) return
        if (focus instanceof HTMLElement && focus !== document.body && !focus.closest(".terminal-host")) focus.focus()
      })
  }, [control, before])

  const run = (item: Item | undefined, split: boolean) => {
    if (!item || item.unavailable) return
    chosen.current = true
    item.run(split, query)
  }

  // A text that is cut in its row stands in full below the list, where it moves no row.
  const [labelCut, setLabelCut] = useState(false)
  const [detailCut, setDetailCut] = useState(false)
  useLayoutEffect(() => {
    const texts = list.current?.querySelectorAll("[aria-selected=true] > .truncate") ?? []
    const [label = false, detail = false] = [...texts].map((text) => text.scrollWidth > text.clientWidth)
    setLabelCut(label)
    setDetailCut(detail)
  }, [shown, current])

  // Only after a key: a title that changes or a pointer over the list must not scroll it.
  useEffect(() => {
    if (!selected.byPointer) list.current?.querySelector("[aria-selected=true]")?.parentElement?.scrollIntoView({ block: "nearest" })
  }, [selected, labelCut, detailCut])

  // After every change of the rows or of the room for them. Scrolling is told by the list.
  useLayoutEffect(() => {
    if (list.current) hideLoneHeadings(list.current)
  })
  useEffect(() => {
    const box = list.current
    if (!box) return
    const observer = new ResizeObserver(() => hideLoneHeadings(box))
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  const select = (index: number, byPointer = false) => setSelected({ id: shown[index]?.id, index, byPointer })
  const move = (to: number) => select(Math.max(0, Math.min(shown.length - 1, to)))
  const onKeyDown = (event: React.KeyboardEvent) => {
    // These keys choose among the suggestions of an input method first.
    if (isComposing(event.nativeEvent)) return
    const { key, ctrlKey, shiftKey } = event
    // With something typed, Home and End move in the text as in any field.
    const toEnds = !shiftKey && (ctrlKey || query === "")
    const row = list.current?.querySelector("[role=option]")?.clientHeight ?? 1
    const page = Math.max(1, Math.floor((list.current?.clientHeight ?? 0) / row) - 1)
    if (key === "ArrowDown") move((current + 1) % Math.max(1, shown.length))
    else if (key === "ArrowUp") move(current > 0 ? current - 1 : shown.length - 1)
    else if (key === "PageDown") move(current + page)
    else if (key === "PageUp") move(current - page)
    else if (key === "Home" && toEnds) move(0)
    else if (key === "End" && toEnds) move(shown.length - 1)
    else if (key === "Enter") run(shown[current], ctrlKey)
    else return
    event.preventDefault()
  }

  const field = (
    <div className="flex h-bar shrink-0 items-center gap-2 border-b px-5 in-data-phone:h-14 in-data-phone:border-t in-data-phone:border-b-0">
      <span className="grid size-5 shrink-0 place-items-center text-muted-foreground">
        <Search className="size-4" />
      </span>
      <input
        ref={input}
        // The dialog itself focuses it a few frames later, and until then typing went to the terminal.
        autoFocus={!phone}
        role="combobox"
        aria-expanded
        aria-controls={`${id}-list`}
        aria-activedescendant={shown[current] && `${id}-${current}`}
        aria-label={label}
        placeholder={placeholder}
        dir="auto"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setSelected({ ...FIRST })
        }}
        onKeyDown={onKeyDown}
        className="h-full min-w-0 flex-1 bg-transparent text-ui outline-none select-text placeholder:text-muted-foreground"
      />
    </div>
  )
  const rows = (
    <div ref={list} onScroll={(event) => hideLoneHeadings(event.currentTarget)} id={`${id}-list`} role="listbox" aria-label={label} className="max-h-[calc(76vh-89px)] in-data-phone:max-h-none in-data-phone:flex-1 soft-edges min-h-0 overflow-y-scroll py-2 pl-2 [--above:8px] [--below:8px] [--under:var(--card)]">
      {shown.map((item, index) => (
        <div key={item.id} role="presentation">
          {item.group !== shown[index - 1]?.group && (item.group !== "New" || index > 0) && (
            <div data-heading dir="auto" title={item.group} className="truncate px-3 text-left pt-3 pb-1 text-caption font-medium text-muted-foreground">
              {item.group}
            </div>
          )}
          <div
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === current}
            aria-disabled={item.unavailable !== undefined || undefined}
            // The web view also reports a move when the list scrolls under a pointer at rest.
            onPointerMove={({ clientX, clientY }) => {
              const last = pointer.current
              pointer.current = { x: clientX, y: clientY }
              if (last && (last.x !== clientX || last.y !== clientY) && index !== current) select(index, true)
            }}
            onClick={(event) => run(item, event.ctrlKey)}
            className={cn("flex h-9 items-center gap-2 rounded-lg px-3 text-ui pointer-coarse:h-13 pointer-coarse:shrink-0", index === current && !phone && "bg-hover", "active:bg-hover", item.unavailable && "text-muted-foreground")}
          >
            {item.icon && <span className="grid size-5 shrink-0 place-items-center text-muted-foreground">{item.icon}</span>}
            <span dir="auto" className={cn("truncate text-left", !item.detail ? "min-w-0 flex-1" : item.noted ? "min-w-1/2" : "w-1/2 shrink-0")} title={item.label}>
              <Marked text={item.label} ranges={item.marks.label} />
            </span>
            {item.detail && (
              <span className="min-w-0 flex-1 truncate tabular-nums text-meta text-muted-foreground" title={item.detail}>
                <Marked text={item.detail} ranges={item.marks.detail} />
              </span>
            )}
            {item.keys && <Kbd keys={item.keys} />}
            {phone && item.close && (
              <button
                type="button"
                aria-label={`Close ${item.label}`}
                onClick={(event) => {
                  event.stopPropagation()
                  item.close?.()
                }}
                className="-mr-3 grid size-12 shrink-0 place-items-center text-muted-foreground active:text-destructive-text"
              >
                <X className="size-4" />
              </button>
            )}
          </div>
        </div>
      ))}
      {shown.length === 0 && <p className="px-3 py-5 text-center text-ui wrap-anywhere text-muted-foreground">Nothing matches “<bdi>{query}</bdi>”.</p>}
    </div>
  )
  // A phone has the search at the bottom, by the thumb, and raises no keyboard until it is tapped.
  if (phone)
    return (
      <Sheet label={label} onClose={() => control.closeSearch()} className="h-[85%]">
        {rows}
        {field}
      </Sheet>
    )
  return (
    <Dialog.Root open onOpenChange={(open) => !open && control.closeSearch()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim" />
        <Dialog.Popup
          data-palette
          aria-label={label}
          initialFocus={input}
          finalFocus={false}
          // A press on the list or its scrollbar would leave the next letters without a field.
          onFocus={(event) => event.target !== input.current && input.current?.focus()}
          className="fixed top-[12vh] left-1/2 z-40 flex max-h-[calc(88vh-8px)] w-140 max-w-[calc(100vw-40px)] -translate-x-1/2 animate-enter flex-col overflow-hidden rounded-2xl bg-card shadow-float outline-none"
        >
          {field}
          {/* It leaves room for the field and one line below, so more lines there grow the window and not into the rows. */}
          {/* The scrollbar’s 8px are the padding on the right, so rows keep their width while typing. */}
          {rows}
          {shown[current] && (labelCut || detailCut || shown[current].hint) && (
            <div className="flex shrink-0 flex-col gap-1 border-t px-5 py-3 text-caption text-muted-foreground has-[>[data-keys-only]:only-child]:in-data-phone:hidden">
              {labelCut && (
                <p dir="auto" className="line-clamp-6 text-left wrap-anywhere text-foreground">
                  <Marked text={shown[current].label} ranges={shown[current].marks.label} />
                </p>
              )}
              {detailCut && (
                <p className="line-clamp-3 font-mono wrap-anywhere">
                  <Marked text={shown[current].detail ?? ""} ranges={shown[current].marks.detail} />
                </p>
              )}
              {!labelCut && !detailCut && <p data-keys-only={shown[current].hint?.startsWith("Enter ") || undefined}>{shown[current].hint}</p>}
            </div>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
