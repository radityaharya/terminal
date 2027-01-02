import { ChevronDown, ChevronUp, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { FindResult } from "@/engine/types"
import { useApp, useControl } from "./context"
import { keepFocus } from "./tabs"

/** The selection that find last started with. While it stays, it doesn't replace what was typed since. */
let taken = ""

/** How often the matches are counted again, as output goes on. */
const COUNT_TIME = 500

/** A terminal is searched upwards from the newest output, and a file downwards. */
export function FindBar({ pane, file = false, replace = false }: { pane: string; file?: boolean; replace?: boolean }) {
  const [insert, setInsert] = useState("")
  const put = (all: boolean) => {
    const found = control.replace(pane, query, insert, all)
    if (found.ok) setResult(found.value)
  }
  const [onwards, back] = file ? (["next", "previous"] as const) : (["previous", "next"] as const)
  const control = useControl()
  const [query, setQuery] = useState(() => control.store.getState().findText)
  const [result, setResult] = useState<FindResult>({ index: -1, count: 0 })
  const input = useRef<HTMLInputElement>(null)
  /** What the field had when find was last asked for. */
  const [offered, setOffered] = useState("")

  const find = (text: string, direction: "next" | "previous") => {
    const found = control.find(pane, text, direction)
    if (found.ok) setResult(found.value)
  }
  const look = (text: string) => {
    setQuery(text)
    control.rememberFind(text)
    find(text, onwards)
  }
  const asked = useApp((state) => state.findAsked)
  useEffect(() => {
    const selection = control.readSelection(pane)
    const text = selection.ok ? selection.value.trim() : ""
    const fresh = text !== taken && !text.includes("\n") ? text : ""
    taken = text
    const start = fresh || control.store.getState().findText
    setOffered(start)
    if (start && (fresh || result.count === 0)) look(start)
  }, [asked])
  useEffect(() => input.current?.select(), [asked, offered])
  // Another tab or pane closes it too, and the marks would stay behind.
  useEffect(() => () => void control.find(pane, ""), [])
  useEffect(() => {
    if (!query) return
    const timer = setInterval(() => {
      const now = control.findCount(pane)
      if (now.ok) setResult((last) => (last.index === now.value.index && last.count === now.value.count ? last : now.value))
    }, COUNT_TIME)
    return () => clearInterval(timer)
  }, [control, pane, query])
  const status = !query ? "" : result.count === 0 ? "No matches" : result.index < 0 ? `${result.count} found` : `${result.index + 1} of ${result.count}`

  return (
    <search
      onMouseDown={keepFocus}
      onKeyDown={(event) => event.key === "Escape" && !event.nativeEvent.isComposing && control.closeFind()}
      className="absolute top-2 right-4 z-20 flex h-10 w-80 max-w-[calc(100%-32px)] animate-enter items-center gap-1 rounded-lg bg-card pr-1 pl-3 shadow-float @max-xs:inset-x-1 @max-xs:top-1 @max-xs:h-auto @max-xs:w-auto @max-xs:max-w-none @max-xs:flex-wrap @max-xs:p-1 @max-[12rem]:max-h-[calc(100%-8px)] @max-[12rem]:gap-0 @max-[12rem]:overflow-y-auto data-replace:h-auto data-replace:flex-wrap data-replace:py-1"
      data-replace={replace || undefined}
    >
      <input
        ref={input}
        value={query}
        aria-label={file ? "Find in file" : "Find in terminal"}
        placeholder="Find"
        spellCheck={false}
        onChange={(event) => look(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) find(query, event.shiftKey ? back : onwards)
        }}
        className="h-full min-w-0 flex-1 in-data-replace:h-8 bg-transparent text-ui outline-none select-text placeholder:text-muted-foreground @max-xs:h-8 @max-xs:basis-full @max-xs:px-2"
      />
      <span role="status" className="px-1 tabular-nums text-key whitespace-nowrap text-muted-foreground @max-[12rem]:min-w-0 @max-[12rem]:basis-full @max-[12rem]:px-2 @max-[12rem]:wrap-anywhere @max-[12rem]:whitespace-normal">
        {status}
      </span>
      <div className="flex gap-1 @max-xs:ml-auto @max-[12rem]:flex-wrap @max-[12rem]:justify-end @max-[12rem]:gap-0 @max-[12rem]:[&>button]:size-mini">
        <Button variant="ghost" size="icon" aria-label="Previous match" title={`Previous match (${file ? "Shift Enter" : "Enter"})`} disabled={result.count === 0} onClick={() => find(query, "previous")}>
          <ChevronUp />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Next match" title={`Next match (${file ? "Enter" : "Shift Enter"})`} disabled={result.count === 0} onClick={() => find(query, "next")}>
          <ChevronDown />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Close find" title="Close (Escape)" onClick={() => control.closeFind()}>
          <X />
        </Button>
      </div>
      {replace && (
        <div className="flex basis-full flex-wrap items-center justify-end gap-1">
          <input
            value={insert}
            aria-label="Replace with"
            placeholder="Replace with"
            spellCheck={false}
            onChange={(event) => setInsert(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && !event.nativeEvent.isComposing && put(false)}
            className="h-8 min-w-24 flex-1 bg-transparent text-ui outline-none select-text placeholder:text-muted-foreground"
          />
          <Button variant="ghost" size="row" disabled={result.count === 0} onClick={() => put(false)}>
            Replace
          </Button>
          <Button variant="ghost" size="row" disabled={result.count === 0} onClick={() => put(true)}>
            All
          </Button>
        </div>
      )}
    </search>
  )
}
