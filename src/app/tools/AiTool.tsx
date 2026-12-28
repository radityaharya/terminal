import { ArrowUp, Check, ChevronRight, CircleSlash, LoaderCircle, Plus, Square, Undo2, X } from "lucide-react"
import { type KeyboardEvent, memo, type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react"
import { useStore } from "zustand"
import type { Assistant, Conversation, Entry, Mode, StepState } from "@/ai/assistant"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { paneTitle } from "@/control/store"
import { cn } from "@/lib/utils"
import { useAgentChats, useApp, useAssistant, useControl } from "../context"
import { EffortMenu, ModelMenu, SmallChoice } from "./AiMenus"
import { isAllowKey, isInSight } from "./allow"
import { Start } from "./ai/AgentPicker"
import { OPENCODE } from "@/ai/agents"
import { ServerStart } from "./ai/AgentPicker"
import { AgentTool } from "./ai/AgentTool"
import { type Doing, handOver, Log } from "./ai/Log"
import { Exact, Reply } from "./ai/Text"
import { ToolHeader } from "./ToolRail"

function useConversation<T>(select: (state: Conversation) => T): T {
  return useStore(useAssistant().store, select)
}

export default function AiTool() {
  const chats = useAgentChats()
  const shown = useStore(chats.store, (state) => state.shown)
  const agent = useStore(chats.store, (state) => state.agent)
  const choosing = useStore(chats.store, (state) => state.choosing)
  if (shown === "agent" && choosing)
    return (
      <>
        <ToolHeader title={OPENCODE.name} detail={choosing.server.name} />
        <ServerStart key={choosing.server.machine} />
      </>
    )
  // A new session is a new view, with nothing left over from the one before.
  return shown === "agent" && agent ? <AgentTool key={agentKey(agent)} agent={agent} /> : <AppTool />
}

const agentKeys = new WeakMap<object, number>()
let agentCount = 0
const agentKey = (agent: object) => agentKeys.get(agent) ?? (agentKeys.set(agent, ++agentCount), agentCount)

function AppTool() {
  const assistant = useAssistant()
  const pane = useConversation((state) => state.pane)
  const empty = useConversation((state) => state.entries.length === 0)
  const title = useApp((state) => (pane && state.panes[pane] ? paneTitle(state.panes[pane], state.settings) : null))
  const startOver = (event: MouseEvent) => {
    handOver(event)
    assistant.clear()
  }
  const control = useControl()
  const connected = useApp((state) => state.settings.ai.baseUrl !== "")
  const onKeyDown = (event: KeyboardEvent) => {
    // Keys pressed in a menu bubble up to here too, but not as the sidebar's own.
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return
    event.preventDefault()
    if (assistant.store.getState().running) assistant.stop()
    else control.showTerminal()
  }
  // A server that is set up while the sidebar is open must not take the keyboard from the settings.
  const [atOpening] = useState(connected)
  return (
    <div className="contents" onKeyDown={onKeyDown}>
      <ToolHeader title="AI" detail={title ? `Working in ${title}` : "No terminal open"}>
        <Button variant="ghost" size="icon" aria-label="New conversation" title="New conversation" disabled={empty} onClick={startOver}>
          <Plus />
        </Button>
      </ToolHeader>
      {connected ? (
        <>
          {empty ? <Welcome /> : <Entries />}
          <Composer takesKeys={atOpening} />
        </>
      ) : (
        <Connect />
      )}
    </div>
  )
}

function Connect() {
  const control = useControl()
  return (
    <Start>
      <div>
        <p className="text-ui">No model server yet</p>
        <p className="mt-1 text-caption text-muted-foreground">Any server with an OpenAI-compatible API works. Nothing is sent before you ask something.</p>
      </div>
      <Button onClick={() => control.openSettings("ai")}>Set up a server</Button>
    </Start>
  )
}

function Welcome() {
  const assistant = useAssistant()
  const previous = useConversation((state) => state.previous !== null)
  return (
    <Start>
      <div>
        <p className="text-ui">Ask about your terminal, or say what to do.</p>
        <p className="mt-1 text-caption text-muted-foreground">
          It reads a terminal only when it needs to. Everything it reads or does is listed here, with the exact text that was shared.
        </p>
      </div>
      {previous && (
        <Button variant="outline" size="row" onClick={(event) => (handOver(event), assistant.bringBack())}>
          <Undo2 />
          Bring back the last conversation
        </Button>
      )}
    </Start>
  )
}

/** What to say while a reply runs. A step in view says it by itself, and arriving text shows that something happens. */
function doingNow(last: Entry | undefined, away: boolean): Doing {
  if (last?.type === "reply") return { word: "Writing", turns: false }
  if (last?.type !== "step" || (last.state !== "waiting" && last.state !== "running")) return { word: "Working", turns: true }
  if (!away) return null
  return last.state === "waiting" ? { word: "Waiting for you", turns: false } : { word: "Working", turns: true }
}

/** The steps someone opened, for when the sidebar is back. */
const opened = new WeakMap<Assistant, Set<number>>()

function Entries() {
  const assistant = useAssistant()
  const entries = useConversation((state) => state.entries)
  const running = useConversation((state) => state.running)
  const last = entries.at(-1)
  return (
    <Log
      owner={assistant}
      items={entries}
      asked={entries.findLast((entry) => entry.type === "user")?.id}
      waits={last?.type === "step" && last.state === "waiting"}
      doing={(away) => (running ? doingNow(last, away) : null)}
      render={(entry) => <EntryView entry={entry} />}
    />
  )
}

const EntryView = memo(function EntryView({ entry }: { entry: Entry }) {
  switch (entry.type) {
    case "user":
      return <p className="ml-auto w-fit max-w-[88%] rounded-lg bg-muted px-3 py-2 text-ui wrap-anywhere whitespace-pre-wrap">{entry.text}</p>
    case "reply":
      return <Reply text={entry.text} />
    case "step":
      return <Step entry={entry} />
    case "stopped":
      return (
        <p className="flex items-center gap-2 text-caption text-muted-foreground">
          <Square className="size-3.5 fill-current" />
          Stopped
        </p>
      )
    case "error":
      return <Problem entry={entry} />
  }
})

function Problem({ entry }: { entry: Extract<Entry, { type: "error" }> }) {
  const control = useControl()
  const assistant = useAssistant()
  const again = useConversation(({ entries, running }) => entry.again && !running && entries.at(-1)?.id === entry.id)
  return (
    <div role="alert" className="flex flex-col items-start gap-2 rounded-lg border p-3 text-ui">
      <p className="flex items-start gap-2">
        <span className="mt-1.5 size-2 shrink-0 rounded-full bg-peach" />
        <span className="min-w-0 wrap-anywhere">{entry.text}</span>
      </p>
      {entry.detail && <p className="text-caption wrap-anywhere text-muted-foreground">The server said: {entry.detail}</p>}
      {(again || entry.fix) && (
        <div className="flex flex-wrap gap-2">
          {again && (
            <Button variant="outline" size="row" onClick={(event) => (handOver(event), void assistant.retry())}>
              Try again
            </Button>
          )}
          {entry.fix && (
            <Button variant="outline" size="row" onClick={() => control.openSettings("ai")}>
              Open settings
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

const STATE: Record<StepState, { word: string; icon: ReactNode }> = {
  waiting: { word: "Waiting for you", icon: null },
  running: { word: "Running", icon: <LoaderCircle className="animate-spin" /> },
  done: { word: "Done", icon: <Check /> },
  failed: { word: "Failed", icon: <X className="text-destructive-text" /> },
  refused: { word: "You said no", icon: <CircleSlash /> },
  stopped: { word: "Stopped", icon: <Square className="fill-current" /> },
  left: { word: "Still running in the terminal", icon: <Square className="fill-current" /> },
  perhapsLeft: { word: "May still be running in the terminal", icon: <Square className="fill-current" /> },
  withdrawn: { word: "Not run, because the terminal changed", icon: <CircleSlash /> },
}

function Request({ label, detail }: { label: string; detail?: string }) {
  const assistant = useAssistant()
  const card = useRef<HTMLDivElement>(null)
  // With a message written, the same press may be meant to send it.
  const writing = useConversation((state) => state.draft.trim() !== "")
  const decide = (yes: boolean) => (event: MouseEvent) => {
    handOver(event)
    assistant.decide(yes)
  }
  useEffect(() => {
    if (writing) return
    const tool = card.current?.closest<HTMLElement>("[data-tool]")
    // Only here and not in the whole window, so that nothing typed in the terminal can allow it.
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const list = card.current?.closest("[role=log]")
      if (!card.current || !list || !isAllowKey(event)) return
      event.preventDefault()
      event.stopPropagation()
      if (!isInSight(card.current.getBoundingClientRect(), list.getBoundingClientRect())) return card.current.scrollIntoView({ block: "end" })
      if (card.current.contains(document.activeElement)) tool?.querySelector("textarea")?.focus()
      assistant.decide(true)
    }
    tool?.addEventListener("keydown", onKeyDown)
    return () => tool?.removeEventListener("keydown", onKeyDown)
  }, [assistant, writing])
  return (
    <div ref={card} role="group" aria-label={label} className="flex flex-col gap-3 rounded-lg border border-input bg-card p-3">
      <p className="text-label wrap-anywhere">{label}?</p>
      {detail && <Exact text={detail} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="brand" size="row" aria-keyshortcuts="Control+Enter" onClick={decide(true)}>
          Allow
        </Button>
        <Button variant="outline" size="row" onClick={decide(false)}>
          Don’t allow
        </Button>
        {/* It works only while the keyboard is in the sidebar. */}
        {!writing && (
          <span className="hidden items-center gap-1 text-caption text-muted-foreground in-[[data-tool]:focus-within]:flex">
            <Kbd keys="Ctrl+Enter" /> allows
          </span>
        )}
      </div>
    </div>
  )
}

function Step({ entry }: { entry: Extract<Entry, { type: "step" }> }) {
  const assistant = useAssistant()
  const [open, setOpen] = useState(() => opened.get(assistant)?.has(entry.id) ?? false)
  const toggle = () => {
    const steps = opened.get(assistant) ?? new Set<number>()
    opened.set(assistant, steps)
    if (open) steps.delete(entry.id)
    else steps.add(entry.id)
    setOpen(!open)
  }
  const { label, detail, state, shared } = entry
  if (state === "waiting") return <Request label={label} detail={detail} />
  const { word, icon } = STATE[state]
  const more = Boolean(detail || shared)
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={more ? open : undefined}
        disabled={!more}
        title={more ? "Show exactly what was done and shared" : undefined}
        onClick={toggle}
        className="flex h-mini w-full items-center gap-2 rounded-xs text-left text-caption text-muted-foreground enabled:hover:text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0"
      >
        {icon}
        <span className="min-w-0 truncate">
          {label}
          {detail && <span className="font-mono text-meta"> {detail.split("\n")[0]}</span>}
        </span>
        <span className={cn("shrink-0", ["running", "done"].includes(state) && "sr-only")}>{word}</span>
        {more && <ChevronRight className={cn("ml-auto transition-transform", open && "rotate-90")} />}
      </button>
      {open && detail && <Exact text={detail} />}
      {open && shared && <Exact text={shared} />}
    </div>
  )
}

const MODES: { value: Mode; label: string; detail: string }[] = [
  { value: "ask", label: "Ask first", detail: "Waits for your yes before every action" },
  { value: "full", label: "Full control", detail: "Acts on its own until you stop it" },
]

function Composer({ takesKeys }: { takesKeys: boolean }) {
  const control = useControl()
  const assistant = useAssistant()
  const draft = useConversation((state) => state.draft)
  const running = useConversation((state) => state.running)
  const mode = useConversation((state) => state.mode)
  const model = useApp((state) => state.settings.ai.model)
  const waiting = useConversation((state) => state.entries.some((entry) => entry.type === "step" && entry.state === "waiting"))
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (takesKeys) field.current?.focus()
  }, [])

  const [choosing, setChoosing] = useState(false)
  const send = () => {
    if (draft.trim() && !model) setChoosing(true)
    else
      void assistant.send(draft).then((result) => {
        if (!result.ok && draft.trim()) control.notify(result.error.message)
      })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      if (!event.repeat) send()
    }
  }
  return (
    <div className="shrink-0 p-2 pt-0">
      <div
        className={cn(
          // 8px wider on both sides than the answers, so that its text lines up with theirs.
          "mx-auto max-w-[calc(var(--container-2xl)+16px)] rounded-lg border border-input bg-card transition-shadow",
          // While a request waits, its Allow button is the one lime thing here.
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
          placeholder="Ask, or say what to do"
          value={draft}
          onChange={(event) => assistant.setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          className="block field-sizing-content max-h-60 w-full resize-none bg-transparent px-[7px] py-2 text-ui outline-none select-text placeholder:text-muted-foreground"
        />
        {/* Always one row: the model's name gives way. */}
        <div className="flex items-center gap-1 px-[3px] pt-1 pb-[3px]">
          <ModelMenu open={choosing} needed={!model && draft.trim() !== ""} onOpenChange={setChoosing} />
          <EffortMenu />
          <div className="flex shrink-0 grow items-center justify-between gap-1">
            <SmallChoice label="Mode" value={mode} options={MODES} attention={mode === "full"} onChange={(next) => assistant.setMode(next)} />
            {running ? (
              <Button size="icon" aria-label="Stop" title="Stop (Escape)" onClick={(event) => (handOver(event), assistant.stop())}>
                <Square className="fill-current" />
              </Button>
            ) : (
              <Button size="icon" aria-label="Send" title="Send (Enter)" disabled={!draft.trim()} onClick={(event) => (handOver(event), send())}>
                <ArrowUp />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
