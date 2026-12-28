import { useVirtualizer } from "@tanstack/react-virtual"
import { ArrowDown } from "lucide-react"
import { type MouseEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { Machine } from "@/control/store"
import type { DockerContainer } from "@/ipc/bindings"
import { useControl } from "../context"
import { isUp, LogBook } from "./docker"
import { SearchField } from "./DockerTool"

const LINE = 18
/** Room above the first line and below the last. */
export const END = 12
const KEPT = 10_000
const TAIL = 1000

/** Whether some of its text is selected, which has to stay in reach of the mouse. */
function isSelected(at: HTMLElement): boolean {
  const selection = getSelection()
  return selection !== null && !selection.isCollapsed && at.contains(selection.anchorNode)
}

/** A container's log as it is written. Only the lines in view exist on the page. `looked` is when the container was last looked at. One that is `gone` leaves its log to read. With `quiet`, what is below says why the log stands still, and while its server is `lost` nothing is read. */
export function DockerLogs({ machine, container, gone, looked, quiet, lost }: { machine: Machine; container: DockerContainer; gone: boolean; looked: number; quiet: boolean; lost: boolean }) {
  const control = useControl()
  const { id } = container
  const up = !gone && isUp(container)
  const book = useRef(new LogBook(KEPT))
  /** Whose log the book is. */
  const owner = useRef(id)
  const [version, setVersion] = useState(0)
  const [ended, setEnded] = useState<{ error: string | null } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState("")
  const wanted = query.trim().toLowerCase()
  const matches = useRef((_line: string): boolean => true)
  matches.current = (line) => line.toLowerCase().includes(wanted)
  const list = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  /** The height it was last laid out for. */
  const height = useRef(0)
  const paper = useRef<HTMLDivElement>(null)
  /** Lines go on past the right edge. */
  const [cut, setCut] = useState(false)
  /** The newest line is out of sight. */
  const [away, setAway] = useState(false)

  // A log ends with its container. One that is up at a later look has started again, however short the break was.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new look can tell.
  useEffect(() => {
    if (up && ended && !quiet) setAttempt(attempt + 1)
  }, [looked, quiet])

  // biome-ignore lint/correctness/useExhaustiveDependencies: every attempt reads the log again.
  useEffect(() => {
    if (lost) return setEnded(null)
    let first = true
    // Why it couldn't be read stays until it can.
    setEnded((last) => (last?.error ? last : null))
    return control.followContainer(machine, id, TAIL, (event) => {
      if (event.type === "ended") setEnded(event)
      if (event.type !== "lines") return
      if (first) {
        // What was there stays until there is something newer to show.
        if (owner.current === id) book.current.readAgain()
        else book.current = book.current.next()
        owner.current = id
        setEnded(null)
        first = false
      }
      const { lines } = book.current
      const left = lines.slice(0, book.current.add(event.lines, event.skipped)).filter(matches.current).length
      // Someone reading further up or selecting keeps the same lines before their eyes.
      if (left > 0 && list.current && (!following.current || isSelected(list.current))) list.current.scrollTop -= left * LINE
      setVersion((version) => version + 1)
    })
  }, [control, machine, id, attempt, lost])

  // biome-ignore lint/correctness/useExhaustiveDependencies: the version stands for the book's contents.
  const lines = useMemo(() => {
    const { lines } = book.current
    return wanted ? lines.filter(matches.current) : lines
  }, [version, wanted])
  const longest = useMemo(() => lines.reduce((most, line) => Math.max(most, line.length), 0), [lines])
  const virtual = useVirtualizer({ count: lines.length, getScrollElement: () => list.current, estimateSize: () => LINE, paddingStart: END, paddingEnd: END, overscan: 10 })
  const shown = virtual.getVirtualItems()

  // biome-ignore lint/correctness/useExhaustiveDependencies: every new line and every search may move the end.
  useLayoutEffect(() => {
    if (following.current && list.current && !isSelected(list.current)) list.current.scrollTop = list.current.scrollHeight
  }, [version, wanted, lines.length])

  const isAway = (at: HTMLElement) => at.scrollHeight - at.scrollTop - at.clientHeight >= LINE
  const look = (at: HTMLElement) => {
    setCut(at.scrollWidth - at.scrollLeft - at.clientWidth > 1)
    setAway(isAway(at))
  }
  const toNewest = ({ currentTarget }: MouseEvent) => {
    const at = list.current
    if (!at) return
    if (isSelected(at)) getSelection()?.removeAllRanges()
    following.current = true
    at.scrollTop = at.scrollHeight
    // The button leaves now, so the keyboard goes on in the log.
    if (document.activeElement === currentTarget) at.focus()
  }
  useLayoutEffect(() => {
    const at = list.current
    if (!at || !paper.current) return
    const observer = new ResizeObserver(() => {
      height.current = at.clientHeight
      if (following.current && !isSelected(at)) at.scrollTop = at.scrollHeight
      // More room may bring the end into view.
      if (!isAway(at)) following.current = true
      look(at)
    })
    observer.observe(at)
    observer.observe(paper.current)
    return () => observer.disconnect()
  }, [])

  const total = book.current.lines.length
  const over = gone ? "This container was removed." : ended && (ended.error ?? (up ? null : "The container isn’t running."))
  return (
    <>
      <SearchField label="Search the log" value={query} onChange={setQuery}>
        {wanted && <span className="shrink-0 font-mono text-key text-muted-foreground">{lines.length.toLocaleString("en")}</span>}
      </SearchField>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={list}
          role="log"
          aria-label={`Log of ${container.name}`}
          tabIndex={0}
          onScroll={({ currentTarget: at }) => {
            // While the size changes, the end moves away without anyone scrolling.
            if (at.clientHeight !== height.current) return
            following.current = !isAway(at)
            look(at)
          }}
          className="corner-scrollbar min-h-0 flex-1 overflow-x-auto overflow-y-scroll px-4 font-mono text-meta font-normal outline-none select-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <div ref={paper} style={{ height: virtual.getTotalSize(), width: `max(100%, ${longest}ch)` }} className="relative">
            {/* Moved as one, so that lines follow each other as text and are copied as lines. */}
            <div style={{ transform: `translateY(${shown[0]?.start ?? 0}px)` }} className="absolute top-0 left-0">
              {shown.map(({ index }) => (
                <div key={wanted ? index : book.current.first + index} data-line className="whitespace-pre">
                  <Line text={lines[index]} wanted={wanted} />
                </div>
              ))}
            </div>
          </div>
        </div>
        {/* Beside both scrollbars, which are 8px wide. */}
        {cut && <span aria-hidden="true" className="pointer-events-none absolute top-0 right-2 bottom-2 w-7 bg-linear-to-l from-background to-transparent" />}
        {away && (
          <Button variant="outline" size="icon" aria-label="Go to the newest line" title="Go to the newest line" onClick={toNewest} className="absolute right-4 bottom-4 bg-card shadow-float hover:bg-muted">
            <ArrowDown />
          </Button>
        )}
      </div>
      {((!quiet && (over || total === 0)) || (wanted && total > 0 && lines.length === 0)) && (
        <p role="status" className="shrink-0 border-t px-4 py-2 text-caption text-muted-foreground">
          {wanted && lines.length === 0 && total > 0 ? "No line matches." : (over ?? "Nothing was written yet.")}
        </p>
      )}
    </>
  )
}

function Line({ text, wanted }: { text: string; wanted: string }) {
  if (!wanted) return text || " "
  const parts = []
  const lower = text.toLowerCase()
  // A few letters change their length in lower case, and then their places don't fit.
  if (lower.length !== text.length) return text
  let from = 0
  for (let at = lower.indexOf(wanted); at >= 0; at = lower.indexOf(wanted, from)) {
    parts.push(text.slice(from, at), <mark key={at}>{text.slice(at, at + wanted.length)}</mark>)
    from = at + wanted.length
  }
  return [...parts, text.slice(from)]
}
