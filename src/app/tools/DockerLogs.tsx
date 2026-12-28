import { useVirtualizer } from "@tanstack/react-virtual"
import { ArrowDown, WrapText } from "lucide-react"
import { type MouseEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { Machine } from "@/control/store"
import { cn } from "@/lib/utils"
import { useControl } from "../context"
import { LogBook } from "./docker"
import { SearchField } from "./DockerTool"

const LINE = 18
/** Room above the first line and below the last. */
export const END = 12
const KEPT = 10_000
const TAIL = 1000

/** Whether long lines are wrapped, in every log until the app closes. */
let wraps = false

/** Whether some of its text is selected, which has to stay in reach of the mouse. */
function isSelected(at: HTMLElement): boolean {
  const selection = getSelection()
  return selection !== null && !selection.isCollapsed && at.contains(selection.anchorNode)
}

/** Whose log it is: a container's, or that of all the tasks of a service. One that is `gone` leaves its log to read. */
export type LogOf = { id: string; name: string; up: boolean; gone: boolean; service?: { tail: number; task: string | null } }

/** A log as it is written. Only the lines in view exist on the page. `looked` is when its owner was last looked at. With `quiet`, what is below says why the log stands still, and while its server is `lost` nothing is read. */
export function DockerLogs({ machine, of, looked, quiet, lost, extra, past }: { machine: Machine; of: LogOf; looked: number; quiet: boolean; lost: boolean; /** Stands beside the search. */ extra?: ReactNode; /** Why no more lines will come, in place of what the log itself would say. */ past?: ReactNode }) {
  const control = useControl()
  const { id, up, gone, service } = of
  const what = service ? "service" : "container"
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
  /** Where it was last scrolled to. */
  const top = useRef(0)
  /** The line at the top of the view, and where it began. */
  const place = useRef<{ number: number; start: number; offset: number } | null>(null)
  const [wrap, setWrap] = useState(wraps)
  /** How many letters fit beside each other. */
  const [columns, setColumns] = useState(80)
  const ruler = useRef<HTMLDivElement>(null)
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
    const follow = service ? control.followService.bind(control, machine, id, service.task, service.tail) : control.followContainer.bind(control, machine, id, TAIL)
    return follow((event) => {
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
      book.current.add(event.lines, event.skipped)
      setVersion((version) => version + 1)
    })
  }, [control, machine, id, attempt, lost])

  // biome-ignore lint/correctness/useExhaustiveDependencies: the version stands for the book's contents.
  const { lines, numbers } = useMemo(() => {
    const { lines, first } = book.current
    const numbers = lines.map((_, index) => first + index)
    if (!wanted) return { lines: [...lines], numbers }
    const found = lines.map(matches.current)
    return { lines: lines.filter((_, index) => found[index]), numbers: numbers.filter((_, index) => found[index]) }
  }, [version, wanted])
  const longest = useMemo(() => lines.reduce((most, line) => Math.max(most, line.length), 0), [lines])
  const virtual = useVirtualizer({
    count: lines.length,
    getScrollElement: () => list.current,
    estimateSize: (index) => (wrap ? Math.max(1, Math.ceil(lines[index].length / columns)) * LINE : LINE),
    // A line may have another height in another width, so it counts as another one there.
    getItemKey: useCallback((index: number) => (wrap ? `${columns} ${numbers[index]}` : numbers[index]), [numbers, wrap, columns]),
    paddingStart: END,
    paddingEnd: END,
    overscan: 10,
  })
  // The place is kept below, whatever moves a line.
  virtual.shouldAdjustScrollPositionOnItemSizeChange = () => false
  const shown = virtual.getVirtualItems()

  const isAway = (at: HTMLElement) => at.scrollHeight - at.scrollTop - at.clientHeight >= LINE
  const look = (at: HTMLElement) => {
    setCut(at.scrollWidth - at.scrollLeft - at.clientWidth > 1)
    setAway(isAway(at))
  }
  const scrollTo = (at: HTMLElement, offset: number) => {
    at.scrollTop = offset
    top.current = at.scrollTop
  }
  const notePlace = (at: HTMLElement) => {
    const line = virtual.getVirtualItemForOffset(at.scrollTop)
    place.current = line ? { number: numbers[line.index], start: line.start, offset: at.scrollTop - line.start } : null
  }

  /** Read before the page changes: a shorter log moves it by itself. */
  const before = list.current?.scrollTop ?? 0
  // Someone reading further up or selecting keeps the same lines before their eyes, whatever changes above them.
  useLayoutEffect(() => {
    const at = list.current
    if (!at) return
    const was = place.current
    if (was && (!following.current || isSelected(at))) {
      const line = virtual.measurementsCache[numbers.indexOf(was.number)]
      if (line) {
        const start = line.start + (was.offset < line.size ? was.offset : line.size - LINE)
        if (start !== was.start + was.offset) scrollTo(at, before + start - was.start - was.offset)
      } else if (!wanted && was.number < (numbers[0] ?? 0)) scrollTo(at, 0)
    }
    notePlace(at)
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: every new line, every search and another width may move the end.
  useLayoutEffect(() => {
    if (following.current && list.current && !isSelected(list.current)) scrollTo(list.current, list.current.scrollHeight)
  }, [lines, wrap, columns])

  const toNewest = ({ currentTarget }: MouseEvent) => {
    const at = list.current
    if (!at) return
    if (isSelected(at)) getSelection()?.removeAllRanges()
    following.current = true
    scrollTo(at, at.scrollHeight)
    // The button leaves now, so the keyboard goes on in the log.
    if (document.activeElement === currentTarget) at.focus()
  }
  useLayoutEffect(() => {
    const at = list.current
    if (!at || !paper.current) return
    const observer = new ResizeObserver(() => {
      const letter = ruler.current?.firstElementChild?.getBoundingClientRect().width
      if (ruler.current && letter) setColumns(Math.max(1, Math.floor(ruler.current.clientWidth / letter)))
      if (following.current && !isSelected(at)) scrollTo(at, at.scrollHeight)
      // More room may bring the end into view.
      if (!isAway(at)) following.current = true
      look(at)
    })
    observer.observe(at)
    observer.observe(paper.current)
    return () => observer.disconnect()
  }, [])

  const total = book.current.lines.length
  const over = gone ? `This ${what} was removed.` : ended && (ended.error ?? (up ? null : `The ${what} isn’t running.`))
  return (
    <>
      <div className="flex shrink-0 items-center border-b pr-2">
        <SearchField label="Search the log" value={query} onChange={setQuery} className="min-w-0 flex-1 border-b-0">
          {wanted && <span className="shrink-0 font-mono text-key text-muted-foreground">{lines.length.toLocaleString("en")}</span>}
        </SearchField>
        {extra}
        <Button
          variant="ghost"
          size="icon"
          aria-label="Wrap long lines"
          aria-pressed={wrap}
          title={wrap ? "Keep each line on one row" : "Wrap long lines"}
          onClick={() => {
            wraps = !wrap
            setWrap(wraps)
          }}
        >
          <WrapText />
        </Button>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={list}
          role="log"
          aria-label={`Log of ${of.name}`}
          tabIndex={0}
          onScroll={({ currentTarget: at }) => {
            // The end also moves away when lines or the size change, but only a person goes up.
            if (!isAway(at)) following.current = true
            else if (at.scrollTop < top.current) following.current = false
            top.current = at.scrollTop
            notePlace(at)
            look(at)
          }}
          className="corner-scrollbar min-h-0 flex-1 overflow-x-auto overflow-y-scroll px-4 font-mono text-meta font-normal outline-none select-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {/* One letter, in the width that text has. */}
          <div ref={ruler} aria-hidden="true" className="invisible h-0 select-none">
            <span>0</span>
          </div>
          <div ref={paper} style={{ height: virtual.getTotalSize(), width: wrap ? undefined : `max(100%, ${longest}ch)` }} className="relative">
            {/* Moved as one, so that lines follow each other as text and are copied as lines. */}
            <div style={{ transform: `translateY(${shown[0]?.start ?? 0}px)` }} className={cn("absolute top-0 left-0", wrap && "right-0")}>
              {shown.map(({ index, key }) => (
                <div key={key} ref={wrap ? virtual.measureElement : undefined} data-index={index} data-line className={wrap ? "break-all whitespace-break-spaces" : "whitespace-pre"}>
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
      {past}
      {((!past && !quiet && (over || total === 0)) || (wanted && total > 0 && lines.length === 0)) && (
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
