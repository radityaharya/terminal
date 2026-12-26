import { ChevronDown, ChevronUp, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { FindResult } from "@/engine/types"
import { useControl } from "./context"

export function FindBar({ pane }: { pane: string }) {
  const control = useControl()
  const [query, setQuery] = useState("")
  const [result, setResult] = useState<FindResult>({ index: -1, count: 0 })
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => input.current?.focus(), [])

  const find = (text: string, direction: "next" | "previous") => {
    const found = control.find(pane, text, direction)
    if (found.ok) setResult(found.value)
  }
  const status = !query ? "" : result.count === 0 ? "No matches" : `${result.index + 1} of ${result.count}`

  return (
    <search className="absolute top-2 right-3 z-20 flex h-10 w-80 max-w-[calc(100%-1.5rem)] animate-enter items-center gap-0.5 rounded-lg bg-card pr-1 pl-3 shadow-float">
      <input
        ref={input}
        value={query}
        aria-label="Find in terminal"
        placeholder="Find"
        spellCheck={false}
        onChange={(event) => {
          setQuery(event.target.value)
          find(event.target.value, "previous")
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") control.closeFind()
          // The newest output is at the bottom, so Enter looks upwards.
          if (event.key === "Enter") find(query, event.shiftKey ? "next" : "previous")
        }}
        className="min-w-0 flex-1 bg-transparent text-label outline-none select-text placeholder:text-muted-foreground"
      />
      <span role="status" className="px-1.5 font-mono text-caption font-medium whitespace-nowrap text-muted-foreground">
        {status}
      </span>
      <Button variant="ghost" size="icon" aria-label="Previous match" title="Previous match (Enter)" disabled={result.count === 0} onClick={() => find(query, "previous")}>
        <ChevronUp />
      </Button>
      <Button variant="ghost" size="icon" aria-label="Next match" title="Next match (Shift Enter)" disabled={result.count === 0} onClick={() => find(query, "next")}>
        <ChevronDown />
      </Button>
      <Button variant="ghost" size="icon" aria-label="Close find" title="Close (Escape)" onClick={() => control.closeFind()}>
        <X />
      </Button>
    </search>
  )
}
