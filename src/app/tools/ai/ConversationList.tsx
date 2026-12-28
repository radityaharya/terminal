import { LoaderCircle, Search, Trash2 } from "lucide-react"
import { Fragment, type KeyboardEvent, type RefObject, useId, useState } from "react"
import { useStore } from "zustand"
import type { Assistant } from "@/ai/assistant"
import { dayOf, isFound, isWaiting, titleOf } from "@/ai/conversations"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useConversations } from "../../context"

type Props = {
  search: RefObject<HTMLInputElement | null>
  query: string
  onQuery(query: string): void
  onOpen(assistant: Assistant): void
  onRemove(assistant: Assistant): void
}

const PAGE = 8

export function ConversationList({ search, query, onQuery, onOpen, onRemove }: Props) {
  const { list, shown } = useStore(useConversations().store)
  const [selected, setSelected] = useState<Assistant>()
  const id = useId()

  // An empty one in view is what "New conversation" made, and isn't listed until something is said.
  const rows = list
    .map((assistant) => ({ assistant, state: assistant.store.getState() }))
    .filter(({ assistant, state }) => (state.entries.length > 0 || (assistant !== shown && state.draft.trim() !== "")) && isFound(state, query))
    .sort((a, b) => b.state.at - a.state.at)
  const at = rows.findIndex(({ assistant }) => assistant === selected)
  const current = at >= 0 ? at : Math.max(0, query ? 0 : rows.findIndex(({ assistant }) => assistant === shown))
  const move = (to: number) => {
    const next = rows[Math.max(0, Math.min(rows.length - 1, to))]
    if (!next) return
    setSelected(next.assistant)
    document.getElementById(`${id}-${rows.indexOf(next)}`)?.scrollIntoView({ block: "nearest" })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    const { key, ctrlKey, shiftKey, currentTarget: field } = event
    const toEnds = !shiftKey && (ctrlKey || query === "")
    const row = rows[current]
    if (key === "ArrowDown") move((current + 1) % Math.max(1, rows.length))
    else if (key === "ArrowUp") move(current > 0 ? current - 1 : rows.length - 1)
    else if (key === "PageDown") move(current + PAGE)
    else if (key === "PageUp") move(current - PAGE)
    else if (key === "Home" && toEnds) move(0)
    else if (key === "End" && toEnds) move(rows.length - 1)
    else if (key === "Enter" && !ctrlKey && row) {
      if (!event.repeat) onOpen(row.assistant)
    } else if (key === "Delete" && row && field.selectionStart === field.value.length) {
      if (!event.repeat) onRemove(row.assistant)
    } else if (key === "Escape" && query) onQuery("")
    else return
    event.preventDefault()
  }
  const now = Date.now()
  return (
    <>
      <div className="flex h-9 shrink-0 items-center gap-2 px-4">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          ref={search}
          role="combobox"
          aria-expanded
          aria-controls={`${id}-list`}
          aria-activedescendant={rows[current] && `${id}-${current}`}
          aria-label="Search conversations"
          placeholder="Search conversations"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            onQuery(event.target.value)
            setSelected(undefined)
          }}
          onKeyDown={onKeyDown}
          className="peer h-full min-w-0 flex-1 bg-transparent text-ui outline-none select-text placeholder:text-muted-foreground"
        />
      </div>
      <div
        id={`${id}-list`}
        role="listbox"
        aria-label="Conversations"
        onMouseDown={(event) => event.preventDefault()}
        className="group/list soft-edges flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2"
      >
        {rows.length === 0 && <p className="px-2 py-2 text-caption text-muted-foreground">{query ? "Nothing found" : "No conversations yet"}</p>}
        {rows.map(({ assistant, state }, index) => {
          const day = dayOf(state.at, now)
          const title = titleOf(state.entries)
          const word = isWaiting(state) ? "Waiting for you" : state.running ? "Writing" : null
          return (
            <Fragment key={keyOf(assistant)}>
              {(index === 0 || dayOf(rows[index - 1].state.at, now) !== day) && (
                <p role="presentation" className="shrink-0 px-2 pt-2 pb-1 text-caption text-muted-foreground">
                  {day}
                </p>
              )}
              <div className="group/row relative flex shrink-0 items-center">
                <div
                  id={`${id}-${index}`}
                  role="option"
                  aria-selected={assistant === shown}
                  onClick={() => onOpen(assistant)}
                  className={cn(
                    "flex min-h-9 min-w-0 flex-1 flex-col justify-center rounded-md py-1 pr-9 pl-2 text-ui hover:bg-hover",
                    assistant === shown && "bg-muted",
                    // Where the keys are, while they are in the search field.
                    index === current && "in-[:has(input:focus)]:bg-hover in-[:has(input:focus)]:ring-1 in-[:has(input:focus)]:ring-ring",
                  )}
                >
                  <span dir="auto" title={title} className="truncate">
                    {title}
                  </span>
                  {word && (
                    <span className="flex items-center gap-1.5 text-caption text-muted-foreground">
                      {word === "Writing" ? <LoaderCircle className="size-3.5 animate-spin" /> : <span className="size-2 rounded-full bg-peach" />}
                      {word}
                    </span>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="mini"
                  tabIndex={-1}
                  aria-label={`Delete “${title}”`}
                  title="Delete"
                  onClick={() => onRemove(assistant)}
                  className="absolute right-1 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
                >
                  <Trash2 />
                </Button>
              </div>
            </Fragment>
          )
        })}
      </div>
    </>
  )
}

const keys = new WeakMap<object, number>()
let count = 0
/** Tells one conversation's views from another's. */
export const keyOf = (assistant: object) => keys.get(assistant) ?? (keys.set(assistant, ++count), count)
