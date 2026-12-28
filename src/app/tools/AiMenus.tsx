import { Popover } from "@base-ui/react/popover"
import { Select } from "@base-ui/react/select"
import { Tooltip } from "@base-ui/react/tooltip"
import { useQuery } from "@tanstack/react-query"
import { useVirtualizer } from "@tanstack/react-virtual"
import { Check, ChevronDown, Gauge, Search, Star } from "lucide-react"
import { type KeyboardEvent, type ReactElement, type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { AiSettings } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { useApp, useControl } from "../context"

const triggerClass =
  "flex h-8 min-w-0 items-center gap-1 rounded-sm px-1.5 text-label whitespace-nowrap text-muted-foreground transition-colors hover:bg-hover hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground"
export const popupClass = "animate-enter rounded-xl bg-card p-menu shadow-float outline-none"
const ROW = 36
/** Lines up with its button, on the other edge if that keeps it inside the panel. */
export const placement = { side: "top", align: "start", sideOffset: 8, collisionPadding: 8, collisionAvoidance: { side: "flip", align: "flip" } } as const

/** The panel a menu belongs to, found from its button. */
export function usePanel() {
  const [button, setButton] = useState<Element | null>(null)
  return [button?.closest("[data-tool]") ?? undefined, setButton] as const
}

/** Where the keyboard was before a menu opened, to go on there after it. */
function useWayBack() {
  const popup = useRef<HTMLDivElement>(null)
  const before = useRef<Element | null>(null)
  const noteOpening = () => {
    before.current = document.activeElement
  }
  const finalFocus = () => {
    const now = document.activeElement
    // A click elsewhere has already taken it there.
    if (now !== document.body && !popup.current?.contains(now)) return false
    return before.current instanceof HTMLElement && before.current !== document.body ? before.current : true
  }
  return { popup, noteOpening, finalFocus }
}

const LIST_AGE = 5 * 60_000

/** Says in full what a short button sets. Not a `title`, which the web view keeps on screen over the open menu. */
const Hint = ({ text, off, children }: { text: string; off: boolean; children: ReactElement }) => (
  <Tooltip.Root disabled={off}>
    <Tooltip.Trigger render={children} />
    <Tooltip.Portal>
      <Tooltip.Positioner side="top" align="start" sideOffset={8} collisionPadding={8} className="z-50">
        <Tooltip.Popup role="tooltip" className="max-w-80 animate-enter rounded-sm bg-card px-2 py-1 text-caption wrap-anywhere shadow-float">
          {text}
        </Tooltip.Popup>
      </Tooltip.Positioner>
    </Tooltip.Portal>
  </Tooltip.Root>
)

function useAi() {
  const control = useControl()
  const ai = useApp((state) => state.settings.ai)
  const change = (part: Partial<AiSettings>) => void control.changeSettings({ ai: { ...ai, ...part } }).then((result) => control.report(result))
  return [ai, change] as const
}

/** Asked for only once a menu opens, as nothing may be sent before the sidebar is used. */
function useModels(open: boolean) {
  const control = useControl()
  const { baseUrl } = useApp((state) => state.settings.ai)
  return useQuery({
    queryKey: ["models", baseUrl],
    enabled: open && baseUrl !== "",
    staleTime: LIST_AGE,
    queryFn: async () => {
      const list = await control.listAiModels()
      if (!list.ok) throw new Error(list.error.message)
      return list.value
    },
  })
}

type ChoiceProps<T extends string> = {
  label: string
  value: T
  options: { value: T; label: string; detail?: string }[]
  attention?: boolean
  /** Shown before the value on the closed control, where the value alone doesn't say what it sets. */
  icon?: ReactNode
  /** The value says nothing worth its room, so only the icon shows. */
  iconOnly?: boolean
  note?: string
  onChange(value: T): void
  onOpenChange?(open: boolean): void
}

/** A select small enough for the composer. */
export function SmallChoice<T extends string>({ label, value, options, attention, icon, iconOnly, note, onChange, onOpenChange }: ChoiceProps<T>) {
  const [panel, button] = usePanel()
  const [open, setOpen] = useState(false)
  const { popup, noteOpening, finalFocus } = useWayBack()
  const change = (next: boolean) => {
    if (next) noteOpening()
    setOpen(next)
    onOpenChange?.(next)
  }
  const name = `${label}: ${options.find((option) => option.value === value)?.label ?? value}`
  return (
    <Select.Root items={options} value={value} onValueChange={(next) => next !== null && onChange(next)} open={open} onOpenChange={change}>
      <Hint text={name} off={open}>
        <Select.Trigger ref={button} aria-label={name} className={cn(triggerClass, "shrink-0")}>
          {attention && <span className="size-2 rounded-full bg-peach" />}
          {icon}
          {!iconOnly && (
            <span className="max-w-24 truncate">
              <Select.Value />
            </span>
          )}
          {!icon && <ChevronDown className="size-3.5" />}
        </Select.Trigger>
      </Hint>
      <Select.Portal>
        <Select.Positioner {...placement} collisionBoundary={panel} alignItemWithTrigger={false} className="z-50">
          <Select.Popup ref={popup} finalFocus={finalFocus} className={cn(popupClass, "min-w-44")}>
            <Select.List>
              {options.map((option) => (
                <Select.Item
                  key={option.value}
                  value={option.value}
                  className={cn("flex items-center justify-between gap-5 rounded-md px-2 text-ui outline-none data-highlighted:bg-hover", option.detail ? "py-2" : "h-9")}
                >
                  <span>
                    <Select.ItemText>{option.label}</Select.ItemText>
                    {option.detail && <span className="block text-caption text-muted-foreground">{option.detail}</span>}
                  </span>
                  <Select.ItemIndicator>
                    <Check className="size-4" />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.List>
            {note && <p className="max-w-48 px-2 py-2 text-caption text-muted-foreground">{note}</p>}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  )
}

const EFFORTS: Record<string, string> = { none: "None", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" }

export function EffortMenu() {
  const [ai, change] = useAi()
  const [open, setOpen] = useState(false)
  const { data } = useModels(open)
  if (!ai.model) return null
  const chosen = ai.efforts[ai.model] ?? ""
  const known = data?.find(({ id }) => id === ai.model)?.efforts
  const offered = known ?? Object.keys(EFFORTS)
  const levels = chosen && !offered.includes(chosen) ? [...offered, chosen] : offered
  const { [ai.model]: _, ...others } = ai.efforts
  return (
    <SmallChoice
      label="Effort"
      icon={<Gauge className="size-3.5 shrink-0" />}
      iconOnly={chosen === ""}
      value={chosen}
      options={[{ value: "", label: "Default" }, ...levels.map((value) => ({ value, label: EFFORTS[value] ?? value }))]}
      note={known ? (known.length === 0 ? "This model has no effort levels." : undefined) : "The server doesn’t say which of these this model accepts."}
      onOpenChange={setOpen}
      onChange={(effort) => change({ efforts: effort ? { ...others, [ai.model]: effort } : others })}
    />
  )
}

type ModelMenuProps = { open: boolean; /** A message waits for a model. */ needed: boolean; onOpenChange(open: boolean): void }

export function ModelMenu({ open, needed, onOpenChange }: ModelMenuProps) {
  const [ai] = useAi()
  const [panel, button] = usePanel()
  const search = useRef<HTMLInputElement>(null)
  const { popup, noteOpening, finalFocus } = useWayBack()
  // The message field opens it as well.
  useLayoutEffect(() => {
    if (open) noteOpening()
  }, [open])
  const name = ai.model ? `Model: ${ai.model}` : "Choose a model"
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Hint text={name} off={open}>
        <Popover.Trigger ref={button} aria-label={name} className={cn(triggerClass, "px-1")}>
          {/* Without the provider in front, which would leave no room for the name itself. */}
          <span className="truncate">{ai.model.split("/").at(-1) || ai.model || "Choose a model"}</span>
          <ChevronDown className="size-3.5 shrink-0" />
        </Popover.Trigger>
      </Hint>
      <Popover.Portal>
        <Popover.Positioner {...placement} collisionBoundary={panel} className="z-50">
          <Popover.Popup ref={popup} aria-label="Models" initialFocus={search} finalFocus={finalFocus} className={cn(popupClass, "w-80")}>
            {needed && <p className="px-2 pt-1 text-caption text-muted-foreground">Choose a model, then send your message.</p>}
            <Models search={search} onDone={() => onOpenChange(false)} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

function Models({ search, onDone }: { search: React.RefObject<HTMLInputElement | null>; onDone(): void }) {
  const [ai, change] = useAi()
  const { data, error, isFetching, refetch } = useModels(true)
  const [query, setQuery] = useState("")
  /** Kept by its name, as a favourite moves to the top. */
  const [selected, setSelected] = useState<string>()
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()

  const rows = useMemo(() => {
    const names = [...new Set([...ai.favourites, ...(ai.model ? [ai.model] : []), ...(data ?? []).map((model) => model.id)])]
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const matching = names.filter((name) => words.every((word) => name.toLowerCase().includes(word)))
    const favourite = (name: string) => ai.favourites.includes(name)
    const found = [...matching.filter(favourite), ...matching.filter((name) => !favourite(name))]
    const typed = query.trim()
    return typed && !names.includes(typed) ? [...found, typed] : found
  }, [ai, data, query])
  const typed = query.trim()
  const isTyped = (name: string) => name === typed && !ai.favourites.includes(name) && ai.model !== name && !data?.some((model) => model.id === name)
  const known = selected === undefined ? -1 : rows.indexOf(selected)
  // Starts at the model in use, so Enter alone changes nothing.
  const start = typed ? 0 : Math.max(0, rows.indexOf(ai.model))
  const current = Math.min(known < 0 ? start : known, rows.length - 1)
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => list.current, estimateSize: () => ROW, overscan: 4, scrollPaddingStart: 24, scrollPaddingEnd: 24 })
  useLayoutEffect(() => virtual.scrollToIndex(current), [query])

  const choose = (model: string) => {
    change({ model })
    onDone()
  }
  const move = (to: number) => {
    if (rows.length === 0) return
    const next = Math.max(0, Math.min(rows.length - 1, to))
    setSelected(rows[next])
    virtual.scrollToIndex(next)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    // These keys choose among the suggestions of an input method first.
    if (event.nativeEvent.isComposing) return
    const { key, ctrlKey, shiftKey } = event
    // With something typed, Home and End move in the text as in any field.
    const toEnds = !shiftKey && (ctrlKey || query === "")
    const page = Math.max(1, Math.floor((list.current?.clientHeight ?? 0) / ROW) - 1)
    if (key === "ArrowDown") move((current + 1) % Math.max(1, rows.length))
    else if (key === "ArrowUp") move(current > 0 ? current - 1 : rows.length - 1)
    else if (key === "PageDown") move(current + page)
    else if (key === "PageUp") move(current - page)
    else if (key === "Home" && toEnds) move(0)
    else if (key === "End" && toEnds) move(rows.length - 1)
    else if (key === "Enter" && rows[current]) {
      // One still held since it opened this list must not choose.
      if (!event.repeat) choose(rows[current])
    } else return
    event.preventDefault()
  }
  return (
    <>
      <div className="flex h-9 items-center gap-2 px-2">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          ref={search}
          role="combobox"
          aria-expanded
          aria-controls={`${id}-list`}
          aria-activedescendant={rows[current] && `${id}-${current}`}
          aria-label="Search or type a model"
          placeholder="Search or type a model"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setSelected(undefined)
          }}
          onKeyDown={onKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent text-ui outline-none select-text placeholder:text-muted-foreground"
        />
      </div>
      <div className="-mx-1.5 my-1 h-px bg-border" />
      <div ref={list} id={`${id}-list`} role="listbox" aria-label="Models" onMouseDown={(event) => event.preventDefault()} className="soft-edges max-h-60 overflow-y-auto [--under:var(--card)]">
        <div style={{ height: virtual.getTotalSize() }} className="relative">
          {virtual.getVirtualItems().map(({ index, start }) => {
            const name = rows[index]
            const favourite = ai.favourites.includes(name)
            return (
              <div key={name} style={{ transform: `translateY(${start}px)` }} className="absolute inset-x-0 top-0 flex h-9 items-center">
                <div
                  id={`${id}-${index}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={index === current}
                  // The web view also reports a move when the list scrolls under a pointer at rest.
                  onPointerMove={({ clientX, clientY }) => {
                    const last = pointer.current
                    pointer.current = { x: clientX, y: clientY }
                    if (last && (last.x !== clientX || last.y !== clientY) && index !== current) setSelected(name)
                  }}
                  onClick={() => choose(name)}
                  onKeyDown={onKeyDown}
                  className={cn("flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md pr-9 pl-2 text-ui", index === current && "bg-hover")}
                >
                  <span title={name} className="min-w-0 flex-1 truncate">
                    {isTyped(name) ? `Use “${name}”` : name}
                  </span>
                  {name === ai.model && <Check className="size-4 shrink-0" />}
                </div>
                {!isTyped(name) && (
                  <Button
                    variant="ghost"
                    size="mini"
                    aria-pressed={favourite}
                    aria-label={favourite ? `Remove ${name} from favourites` : `Add ${name} to favourites`}
                    onClick={() => change({ favourites: favourite ? ai.favourites.filter((other) => other !== name) : [...ai.favourites, name] })}
                    className="absolute right-1 aria-pressed:bg-transparent"
                  >
                    <Star className={favourite ? "fill-current" : undefined} />
                  </Button>
                )}
              </div>
            )
          })}
        </div>
      </div>
      {isFetching && (
        <p role="status" className="px-2 py-2 text-caption text-muted-foreground">
          Loading the server’s models
        </p>
      )}
      {error && !isFetching && (
        <div className="flex flex-col items-start gap-2 p-2">
          <p className="text-caption wrap-anywhere text-muted-foreground">No list of models: {error.message} You can type a name above.</p>
          <Button variant="outline" size="row" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      )}
    </>
  )
}
