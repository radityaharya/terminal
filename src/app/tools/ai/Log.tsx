import { ArrowDown, LoaderCircle } from "lucide-react"
import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** Lines stay short enough to read when the panel is expanded. */
export const COLUMN = "mx-auto w-full max-w-2xl"

/** For a button that goes away or can't be used once it is pressed: the keyboard moves on to the message field. */
export function handOver({ currentTarget }: { currentTarget: Element }) {
  if (document.activeElement === currentTarget) currentTarget.closest("[data-tool]")?.querySelector<HTMLElement>("[data-message]")?.focus()
}

export type Doing = { word: string; turns: boolean } | null

/** Text being selected must not move away under the pointer. */
const isSelecting = (list: Element) => {
  const selection = getSelection()
  return selection?.type === "Range" && list.contains(selection.anchorNode)
}

const isAtEnd = (list: Element) => list.scrollHeight - list.scrollTop - list.clientHeight < 4

/** Where someone had scrolled up to, for when the sidebar is back. */
const places = new WeakMap<object, { asked: number | undefined; id: string; top: number }>()

type Props<T> = {
  /** Whose conversation this is, which remembers the place in it. */
  owner: object
  items: T[]
  render(item: T): ReactNode
  /** The last message of the user. */
  asked: number | undefined
  /** Something in it waits for the user. */
  waits: boolean
  doing(away: boolean): Doing
  /** Below the items. */
  children?: ReactNode
}

export function Log<T extends { id: number }>({ owner, items, render, asked, waits, doing: now, children }: Props<T>) {
  const list = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  // Stays at the end while it grows, until the user scrolls up.
  const following = useRef(true)
  const [away, setAway] = useState(false)
  /** The first entry in view and where it is, to stay there when another width lays the text out anew. */
  const top = useRef<{ entry: Element; at: number; height: number } | null>(null)
  const width = useRef(0)
  const note = (at: Element) => {
    if (at.clientWidth !== width.current) return
    const edge = at.getBoundingClientRect().top
    const entry = !following.current && [...at.querySelectorAll("[data-entry]")].find((entry) => entry.getBoundingClientRect().bottom > edge)
    if (!entry) return void (top.current = null)
    const box = entry.getBoundingClientRect()
    top.current = { entry, at: box.top - edge, height: box.height }
  }
  useLayoutEffect(() => {
    if (!list.current || !content.current) return
    width.current = list.current.clientWidth
    const observer = new ResizeObserver(() => {
      const at = list.current
      if (!at) return
      const follows = following.current && !isSelecting(at)
      if (follows) at.scrollTop = at.scrollHeight
      else if (at.clientWidth !== width.current && top.current?.entry.isConnected) {
        const box = top.current.entry.getBoundingClientRect()
        // Of one that is partly above, as much of it stays above as before.
        const above = top.current.at < 0 ? (top.current.at / top.current.height) * box.height : top.current.at
        at.scrollTop += box.top - at.getBoundingClientRect().top - above
      }
      width.current = at.clientWidth
      setAway(!follows && !isAtEnd(at))
    })
    observer.observe(list.current)
    observer.observe(content.current)
    return () => observer.disconnect()
  }, [])
  // From the message field too, as nothing else scrolls the conversation without the pointer.
  useEffect(() => {
    const tool = list.current?.closest<HTMLElement>("[data-tool]")
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const turn = event.key === "PageUp" ? -1 : event.key === "PageDown" ? 1 : 0
      const field = event.target instanceof HTMLTextAreaElement ? event.target : null
      const held = event.ctrlKey || event.shiftKey || event.altKey || event.metaKey
      // A message long enough to scroll keeps these for itself, and a search field has its own list.
      if (!turn || held || !list.current || event.target instanceof HTMLInputElement || (field && field.scrollHeight > field.clientHeight)) return
      event.preventDefault()
      if (turn < 0) following.current = false
      list.current.scrollTop += turn * (list.current.clientHeight - 40)
    }
    tool?.addEventListener("keydown", onKeyDown)
    return () => tool?.removeEventListener("keydown", onKeyDown)
  }, [])
  useEffect(() => {
    const at = list.current
    const show = (event: Event) => {
      const entry = at?.querySelector(`[data-entry="${(event as CustomEvent<number>).detail}"]`)
      if (!entry) return
      following.current = false
      setAway(true)
      entry.scrollIntoView({ block: "center" })
    }
    at?.addEventListener("show-entry", show)
    return () => at?.removeEventListener("show-entry", show)
  }, [])
  const latest = useRef(asked)
  latest.current = asked
  // Whether something came while the user was looking further up.
  const seen = useRef(items.at(-1))
  const [fresh, setFresh] = useState(false)
  useLayoutEffect(() => {
    if (following.current) setFresh(false)
    else if (seen.current !== items.at(-1)) setFresh(true)
    seen.current = items.at(-1)
  }, [items, away])
  // Someone who sends a message wants to see it and its answer, wherever they had scrolled to.
  const goToEnd = () => {
    following.current = true
    setAway(false)
    if (!list.current) return
    if (isSelecting(list.current)) getSelection()?.removeAllRanges()
    list.current.scrollTop = list.current.scrollHeight
  }
  useLayoutEffect(() => {
    const place = places.get(owner)
    const at = list.current
    const entry = place && place.asked === asked && at?.querySelector(`[data-entry="${place.id}"]`)
    if (!at || !entry) return goToEnd()
    following.current = false
    setAway(true)
    at.scrollTop += entry.getBoundingClientRect().top - at.getBoundingClientRect().top - place.top
  }, [asked])
  useLayoutEffect(() => {
    const at = list.current
    return () => {
      if (!at) return
      const { top } = at.getBoundingClientRect()
      const first = !following.current && [...at.querySelectorAll<HTMLElement>("[data-entry]")].find((entry) => entry.getBoundingClientRect().bottom > top)
      if (!first) return void places.delete(owner)
      places.set(owner, { asked: latest.current, id: first.dataset.entry!, top: first.getBoundingClientRect().top - top })
    }
  }, [])
  const doing = now(away)
  const below = waits ? "Waiting for you below" : fresh ? "New below" : "Go to the end"
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={list}
        role="log"
        aria-label="Conversation"
        // While its text is selected the keyboard is here, so the keys of the sidebar go on working.
        tabIndex={-1}
        onScroll={({ currentTarget: at }) => {
          if (isAtEnd(at)) following.current = true
          setAway(!following.current)
          note(at)
        }}
        // Only the user's own scrolling counts: the list also moves when an entry changes its size.
        onWheel={({ currentTarget: at, deltaY }) => {
          if (deltaY < 0 && at.scrollTop > 0) following.current = false
        }}
        onPointerDown={({ currentTarget: at, nativeEvent }) => {
          if (nativeEvent.target === at && nativeEvent.offsetX >= at.clientWidth) following.current = false
        }}
        className="soft-edges min-h-0 flex-1 overflow-y-scroll pr-2 pl-4 outline-none select-text"
      >
        <div ref={content} className={cn(COLUMN, "flex flex-col gap-3 pt-4 pb-2")}>
          {items.map((entry) => (
            // Entries out of view are neither laid out nor painted.
            <div key={entry.id} data-entry={entry.id} className="shrink-0 [contain-intrinsic-size:auto_60px] [content-visibility:auto]">
              {render(entry)}
            </div>
          ))}
          {children}
        </div>
      </div>
      {/* Always there, so nothing moves when something shows in it. */}
      <div className="shrink-0 px-4">
        <div className={cn(COLUMN, "flex h-8 items-center justify-between")}>
          <p role="status" className="flex items-center gap-2 text-caption text-muted-foreground">
            {doing?.turns && <LoaderCircle className="size-3.5 animate-spin" />}
            {doing?.word}
          </p>
          {away && (
            <Button variant="outline" size="mini" aria-label="Go to the end" onClick={(event: MouseEvent) => (handOver(event), goToEnd())} className="ml-auto w-auto gap-1.5 px-2 text-caption">
              <ArrowDown />
              {below}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
