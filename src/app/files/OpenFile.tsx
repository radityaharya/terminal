import { Dialog } from "@base-ui/react/dialog"
import { File, LoaderCircle, Search } from "lucide-react"
import { type KeyboardEvent, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { visible } from "@/ai/diff"
import type { Limit, Listed } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { isComposing } from "../composing"
import { useApp, useControl } from "../context"
import { placeIn } from "../filter"
import { matching, type Named, named, typedPath } from "./match"

const MOST_SHOWN = 100

type Listing = { folder: string | null; loading: boolean; short: Limit | null; unread: boolean; problem: string | null }
const STARTING: Listing = { folder: null, loading: true, short: null, unread: false, problem: null }

/** “Open a file”: what is below the folder of the terminal in use, on its own machine. */
export function OpenFile() {
  const control = useControl()
  const home = useApp((state) => state.home)
  const [source] = useState(() => control.fileSource())
  const names = useRef<Named[]>([])
  const [count, setCount] = useState(0)
  const [listing, setListing] = useState<Listing>(STARTING)
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState(0)
  // Typing never waits for the list.
  const sought = useDeferredValue(query)
  const counted = useDeferredValue(count)
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const pointer = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    if (!source) return
    names.current = []
    setCount(0)
    setListing(STARTING)
    let over = false
    const receive = (listed: Listed) => {
      if (over) return
      if (listed.type === "files") {
        for (const name of listed.names) names.current.push(named(name))
        setCount(names.current.length)
      } else
        setListing((listing) => {
          if (listed.type === "folder") return { ...listing, folder: listed.folder }
          if (listed.type === "done") return { ...listing, loading: false, short: listed.short, unread: listed.unread }
          const problem = listed.type === "failed" ? listed.reason : "The folder of this terminal isn’t certain, so type a full path, or one that starts with ~."
          return { ...listing, loading: false, problem }
        })
    }
    const stop = control.listFiles(source, receive)
    return () => {
      over = true
      stop()
    }
  }, [control, source])

  const found = useMemo(() => matching(names.current, sought, MOST_SHOWN), [sought, counted])
  const typed = typedPath(sought)
  // A path that is typed in full is looked for by itself, also where nothing is listed.
  const asked = typed && (/^[/~]/.test(typed.path) ? typed.path : listing.folder !== null ? `${listing.folder.replace(/\/$/, "")}/${typed.path}` : null)
  const [there, setThere] = useState<{ asked: string; path: string | null }>()
  useEffect(() => {
    if (!source || !asked) return
    let wanted = true
    // Not for every letter of it, as a server is asked.
    const later = setTimeout(() => void control.fileAt(source, asked).then((path) => wanted && setThere({ asked, path })), 120)
    return () => {
      wanted = false
      clearTimeout(later)
    }
  }, [asked])
  const exact = asked && there?.asked === asked ? there.path : null

  const rows = useMemo(() => {
    const whole = (name: string) => `${listing.folder!.replace(/\/$/, "")}/${name}`
    const listed = listing.folder === null ? [] : found.shown.map((name) => ({ key: whole(name), name, line: 1, column: 1 }))
    return exact ? [{ key: exact, name: exact, line: typed!.line, column: typed!.column }, ...listed.filter((row) => row.key !== exact)] : listed
  }, [found, exact, listing.folder, typed?.line, typed?.column])
  const current = Math.max(0, Math.min(selected, rows.length - 1))

  const open = (row: (typeof rows)[number] | undefined) => {
    if (!row || !source) return
    // The pane takes the keyboard once it is on screen.
    flushSync(() => control.showTerminal())
    control.report(control.openFile(row.key, { from: source.pane, line: row.line, column: row.column }))
  }
  const move = (to: number) => {
    const next = Math.max(0, Math.min(rows.length - 1, to))
    setSelected(next)
    list.current?.querySelector(`[id="${id}-${next}"]`)?.scrollIntoView({ block: "nearest" })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (isComposing(event.nativeEvent)) return
    const { key, ctrlKey, shiftKey, repeat } = event
    const toEnds = !shiftKey && (ctrlKey || query === "")
    const page = Math.max(1, Math.floor((list.current?.clientHeight ?? 0) / 36) - 1)
    if (key === "ArrowDown") move((current + 1) % Math.max(1, rows.length))
    else if (key === "ArrowUp") move(current > 0 ? current - 1 : rows.length - 1)
    else if (key === "PageDown") move(current + page)
    else if (key === "PageUp") move(current - page)
    else if (key === "Home" && toEnds) move(0)
    else if (key === "End" && toEnds) move(rows.length - 1)
    else if (key === "Enter") {
      // Only what is shown for what is typed, not for what was.
      if (!repeat && sought === query) open(rows[current])
    } else return
    event.preventDefault()
  }

  const folder = listing.folder === null ? null : source?.server === null ? placeIn({ server: null, cwd: listing.folder }, home) : listing.folder
  const notes = [
    listing.loading && `Looking… ${count.toLocaleString("en")} ${count === 1 ? "file" : "files"}`,
    listing.short === "names" && `Only the first ${count.toLocaleString("en")} files are listed. Type a path to open another.`,
    listing.short === "time" && "Looking stopped after 5 seconds, so some files are missing.",
    listing.unread && "Some folders couldn’t be opened.",
    found.count > MOST_SHOWN && `Showing ${MOST_SHOWN} of ${found.count.toLocaleString("en")}${sought.trim() ? " matches" : ""}.`,
  ].filter(Boolean)
  const nothing =
    source === null ? "There is no terminal here to take a folder from."
    : rows.length > 0 ? null
    : listing.problem ? listing.problem
    : listing.loading ? null
    : asked ? (there?.asked === asked ? "There is no file there." : null)
    : count === 0 ? "There are no files in this folder."
    : "Nothing matches."

  return (
    <Dialog.Root open onOpenChange={(open) => !open && control.closeSearch()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim" />
        <Dialog.Popup
          data-palette
          aria-label="Open a file"
          initialFocus={input}
          finalFocus={false}
          onFocus={(event) => event.target !== input.current && input.current?.focus()}
          className="fixed top-[12vh] left-1/2 z-40 flex h-140 max-h-[calc(88vh-8px)] w-140 max-w-[calc(100vw-40px)] -translate-x-1/2 animate-enter flex-col overflow-hidden rounded-2xl bg-card shadow-float outline-none"
        >
          <div className="flex h-bar shrink-0 items-center gap-2 border-b px-5">
            <span className="grid size-5 shrink-0 place-items-center text-muted-foreground">
              <Search className="size-4" />
            </span>
            <input
              ref={input}
              autoFocus
              role="combobox"
              aria-expanded
              aria-controls={`${id}-list`}
              aria-activedescendant={rows[current] && `${id}-${current}`}
              aria-label="Open a file"
              placeholder="Type a name or a path"
              dir="auto"
              spellCheck={false}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setSelected(0)
                list.current?.scrollTo({ top: 0 })
              }}
              onKeyDown={onKeyDown}
              className="h-full min-w-0 flex-1 bg-transparent text-ui outline-none select-text placeholder:text-muted-foreground"
            />
          </div>
          {source && (
            <p title={folder ?? undefined} className="flex shrink-0 gap-1 px-5 pt-2 text-caption text-muted-foreground">
              <bdi className="max-w-1/2 shrink-0 truncate">{source.server ?? "This computer"}</bdi>
              {folder !== null && (
                <>
                  <span>·</span>
                  <bdi className="min-w-0 truncate">{visible(folder)}</bdi>
                </>
              )}
            </p>
          )}
          <div ref={list} id={`${id}-list`} role="listbox" aria-label="Files" className="soft-edges min-h-0 flex-1 overflow-y-scroll py-2 pl-2 [--above:8px] [--below:8px] [--under:var(--card)]">
            {rows.map((row, index) => {
              const at = row.name.lastIndexOf("/") + 1
              return (
                <div
                  key={row.key}
                  id={`${id}-${index}`}
                  role="option"
                  aria-selected={index === current}
                  title={row.key}
                  onPointerMove={({ clientX, clientY }) => {
                    const last = pointer.current
                    pointer.current = { x: clientX, y: clientY }
                    if (last && (last.x !== clientX || last.y !== clientY) && index !== current) setSelected(index)
                  }}
                  onClick={() => open(row)}
                  className={cn("flex h-9 shrink-0 items-center gap-2 rounded-lg px-3 text-ui [contain-intrinsic-size:auto_36px] [content-visibility:auto]", index === current && "bg-hover")}
                >
                  <File className="size-4 shrink-0 text-muted-foreground" />
                  <bdi className="max-w-[70%] shrink-0 truncate">{visible(row.name.slice(at))}</bdi>
                  {at > 1 && <bdi className="min-w-0 flex-1 truncate font-mono text-meta text-muted-foreground">{visible(row.name.slice(0, at - 1))}</bdi>}
                </div>
              )
            })}
            {nothing && <p className="px-3 py-5 text-center text-ui wrap-anywhere text-muted-foreground">{nothing}</p>}
          </div>
          {/* Always there, so that nothing moves when something shows in it. */}
          <p role="status" className="flex min-h-9 shrink-0 items-center gap-2 border-t px-5 py-2 text-caption text-muted-foreground">
            {listing.loading && source && <LoaderCircle className="size-3.5 shrink-0 animate-spin" />}
            <span>{notes.join(" ") || (listing.problem ? "" : "Enter opens it beside the terminal")}</span>
          </p>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
