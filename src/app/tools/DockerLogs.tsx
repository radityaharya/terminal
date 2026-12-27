import { useVirtualizer } from "@tanstack/react-virtual"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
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

/** A container's log as it is written. Only the lines in view exist on the page. */
export function DockerLogs({ machine, container }: { machine: Machine; container: DockerContainer }) {
  const control = useControl()
  const { id } = container
  const up = isUp(container)
  const book = useRef(new LogBook(KEPT))
  const [version, setVersion] = useState(0)
  const [ended, setEnded] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const list = useRef<HTMLDivElement>(null)
  const following = useRef(true)

  // A container that starts again goes on writing the same log.
  useEffect(() => {
    book.current = new LogBook(KEPT)
    following.current = true
    setEnded(null)
    return control.followContainer(machine, id, TAIL, (event) => {
      if (event.type === "ended") setEnded(event.error ?? "The container isn’t running.")
      if (event.type !== "lines") return
      const gone = book.current.add(event.lines, event.skipped)
      // Someone reading further up keeps the same lines before their eyes.
      if (gone > 0 && !following.current && list.current) list.current.scrollTop -= gone * LINE
      setVersion((version) => version + 1)
    })
  }, [control, machine, id, up])

  const wanted = query.trim().toLowerCase()
  // biome-ignore lint/correctness/useExhaustiveDependencies: the version stands for the book's contents.
  const lines = useMemo(() => {
    const { lines } = book.current
    return wanted ? lines.filter((line) => line.toLowerCase().includes(wanted)) : lines
  }, [version, wanted])
  const longest = useMemo(() => lines.reduce((most, line) => Math.max(most, line.length), 0), [lines])
  const virtual = useVirtualizer({ count: lines.length, getScrollElement: () => list.current, estimateSize: () => LINE, paddingStart: END, paddingEnd: END, overscan: 10 })
  const shown = virtual.getVirtualItems()

  // biome-ignore lint/correctness/useExhaustiveDependencies: every new line and every search may move the end.
  useLayoutEffect(() => {
    if (following.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [version, wanted, lines.length])

  const total = book.current.lines.length
  return (
    <>
      <SearchField label="Search the log" value={query} onChange={setQuery}>
        {wanted && <span className="shrink-0 font-mono text-key text-muted-foreground">{lines.length.toLocaleString("en")}</span>}
      </SearchField>
      <div
        ref={list}
        role="log"
        aria-label={`Log of ${container.name}`}
        tabIndex={0}
        onScroll={({ currentTarget: at }) => {
          following.current = at.scrollHeight - at.scrollTop - at.clientHeight < LINE
        }}
        className="corner-scrollbar min-h-0 flex-1 overflow-auto px-4 font-mono text-meta font-normal outline-none select-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <div style={{ height: virtual.getTotalSize(), width: `max(100%, ${longest}ch)` }} className="relative">
          {/* Moved as one, so that lines follow each other as text and are copied as lines. */}
          <div style={{ transform: `translateY(${shown[0]?.start ?? 0}px)` }} className="absolute top-0 left-0">
            {shown.map(({ index }) => (
              <div key={index} data-line className="whitespace-pre">
                <Line text={lines[index]} wanted={wanted} />
              </div>
            ))}
          </div>
        </div>
      </div>
      {(ended || total === 0 || (wanted && lines.length === 0)) && (
        <p role="status" className="shrink-0 border-t px-4 py-2 text-caption text-muted-foreground">
          {wanted && lines.length === 0 && total > 0 ? "No line matches." : (ended ?? "Nothing was written yet.")}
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
