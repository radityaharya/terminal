import { Popover } from "@base-ui/react/popover"
import { ArrowUp, Check, ChevronDown, Gauge, Search, Square } from "lucide-react"
import { type KeyboardEvent, useEffect, useRef, useState } from "react"
import { useStore } from "zustand"
import type { AgentSession, Option } from "@/ai/session"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useKeys } from "../../context"
import { SmallChoice } from "../AiMenus"
import { handOver } from "./Log"

/** The agent's own models, each with its provider in front. */
function ModelChoice({ agent, option }: { agent: AgentSession; option: Option }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [at, setAt] = useState(0)
  const [panel, setPanel] = useState<Element | null>(null)
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = option.choices.filter(({ value, label }) => words.every((word) => `${value} ${label}`.toLowerCase().includes(word)))
  const current = Math.min(at, found.length - 1)
  const change = (next: boolean) => {
    setOpen(next)
    setQuery("")
    setAt(Math.max(0, option.choices.findIndex((choice) => choice.value === option.value)))
  }
  const choose = (value: string) => {
    change(false)
    if (value !== option.value) void agent.setOption(option.id, value)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === "ArrowDown") setAt((current + 1) % Math.max(1, found.length))
    else if (event.key === "ArrowUp") setAt(current > 0 ? current - 1 : found.length - 1)
    else if (event.key === "Enter" && found[current]) {
      if (!event.repeat) choose(found[current].value)
    } else return
    event.preventDefault()
  }
  return (
    <Popover.Root open={open} onOpenChange={change}>
      <Popover.Trigger
        ref={(node: HTMLButtonElement | null) => setPanel(node?.closest("[data-tool]") ?? null)}
        aria-label={`Model: ${option.value}`}
        title={open ? undefined : option.value}
        className="flex h-8 min-w-0 items-center gap-1 rounded-sm px-1 text-label whitespace-nowrap text-muted-foreground transition-colors hover:bg-hover hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground"
      >
        <span className="truncate">{option.value}</span>
        <ChevronDown className="size-3.5 shrink-0" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={8} collisionPadding={8} collisionBoundary={panel ?? undefined} className="z-50">
          <Popover.Popup aria-label="Models" className="w-80 animate-enter rounded-xl bg-card p-menu shadow-float outline-none">
            <div className="flex h-9 items-center gap-2 px-2">
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                autoFocus
                aria-label="Search models"
                placeholder="Search models"
                spellCheck={false}
                value={query}
                onChange={(event) => (setQuery(event.target.value), setAt(0))}
                onKeyDown={onKeyDown}
                className="h-full min-w-0 flex-1 bg-transparent text-ui outline-none select-text placeholder:text-muted-foreground"
              />
            </div>
            <div className="-mx-1.5 my-1 h-px bg-border" />
            <div role="listbox" aria-label="Models" className="soft-edges max-h-60 overflow-y-auto [--under:var(--card)]">
              {found.map((choice, index) => (
                <div
                  key={choice.value}
                  ref={(node) => void (index === current && node?.scrollIntoView({ block: "nearest" }))}
                  role="option"
                  aria-selected={index === current}
                  onPointerMove={() => setAt(index)}
                  onClick={() => choose(choice.value)}
                  className={cn("flex h-9 items-center gap-2 rounded-md px-2 text-ui", index === current && "bg-hover")}
                >
                  <span title={choice.value} className="min-w-0 flex-1 truncate">
                    {choice.value}
                  </span>
                  {choice.value === option.value && <Check className="size-4 shrink-0" />}
                </div>
              ))}
              {found.length === 0 && <p className="px-2 py-2 text-caption text-muted-foreground">No such model.</p>}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function AgentComposer({ agent, takesKeys }: { agent: AgentSession; takesKeys: boolean }) {
  const draft = useStore(agent.store, (state) => state.draft)
  const running = useStore(agent.store, (state) => state.running)
  const phase = useStore(agent.store, (state) => state.phase)
  const options = useStore(agent.store, (state) => state.options)
  const waiting = useStore(agent.store, (state) => state.requests.length > 0)
  const stopKeys = useKeys("stopAgent")
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (takesKeys) field.current?.focus()
  }, [])
  const model = options.find((option) => option.category === "model" || option.id === "model")
  const effort = options.find((option) => option.category === "thought_level" || option.id === "effort")
  const mode = options.find((option) => option !== model && option !== effort && (option.category === "mode" || option.id === "mode"))
  const hosted = model && agent.agent.hosted(model.value, model.choices.map((choice) => choice.value))
  const send = () => void agent.send(draft)
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === "Enter" && !event.shiftKey && !event.ctrlKey) {
      event.preventDefault()
      if (!event.repeat) send()
    }
  }
  const select = (option: Option, icon?: React.ReactNode) => (
    <SmallChoice
      label={option.name}
      icon={icon}
      value={option.value}
      options={option.choices.map(({ value, label }) => ({ value, label }))}
      onChange={(value) => void agent.setOption(option.id, value)}
    />
  )
  return (
    <div className="shrink-0 p-2 pt-0">
      <div className="mx-auto max-w-[calc(var(--container-2xl)+16px)]">
        {hosted && (
          <p className="flex items-start gap-2 px-2 pb-2 text-caption text-muted-foreground">
            <span className="mt-1 size-2 shrink-0 rounded-full bg-peach" />
            This model is hosted by {agent.agent.name}. What you send, with your code, leaves this computer.
          </p>
        )}
        <div
          className={cn(
            "rounded-lg border border-input bg-card transition-shadow",
            waiting
              ? "has-[textarea:focus]:border-foreground has-[textarea:focus]:ring-1 has-[textarea:focus]:ring-foreground"
              : "has-[textarea:focus]:border-ring has-[textarea:focus]:ring-3 has-[textarea:focus]:ring-brand-halo",
          )}
        >
          <textarea
            ref={field}
            data-message
            rows={1}
            aria-label="Message"
            placeholder={`Tell ${agent.agent.name} what to do`}
            value={draft}
            onChange={(event) => agent.setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            className="block field-sizing-content max-h-60 w-full resize-none bg-transparent px-[7px] py-2 text-ui outline-none select-text placeholder:text-muted-foreground"
          />
          <div className="flex items-center gap-1 px-[3px] pt-1 pb-[3px]">
            {model && <ModelChoice agent={agent} option={model} />}
            {effort && select(effort, <Gauge className="size-3.5 shrink-0" />)}
            <div className="flex shrink-0 grow items-center justify-between gap-1">
              <span className="flex">{mode && select(mode)}</span>
              {running ? (
                <Button size="icon" aria-label="Stop" title={stopKeys ? `Stop (Escape, or ${stopKeys} from a terminal)` : "Stop (Escape)"} onClick={(event) => (handOver(event), agent.stop())}>
                  <Square className="fill-current" />
                </Button>
              ) : (
                <Button size="icon" aria-label="Send" title="Send (Enter)" disabled={!draft.trim() || phase !== "ready"} onClick={(event) => (handOver(event), send())}>
                  <ArrowUp />
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
