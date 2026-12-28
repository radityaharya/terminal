import { Popover } from "@base-ui/react/popover"
import { ArrowUp, Check, ChevronRight, CircleSlash, LoaderCircle, MessagesSquare, Plus, Square, X } from "lucide-react"
import { type KeyboardEvent, memo, type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useStore } from "zustand"
import type { Assistant, Conversation, Entry, Mode, StepState } from "@/ai/assistant"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { paneTitle } from "@/control/store"
import { cn } from "@/lib/utils"
import { isWaiting, titleOf } from "@/ai/conversations"
import { useAgentChats, useApp, useAssistant, useControl, useConversations } from "../context"
import { EffortMenu, ModelMenu, placement, popupClass, SmallChoice, usePanel } from "./AiMenus"
import { isAllowKey, isInSight } from "./allow"
import { Start } from "./ai/AgentPicker"
import { OPENCODE } from "@/ai/agents"
import { ServerStart } from "./ai/AgentPicker"
import { AgentTool } from "./ai/AgentTool"
import { type Command, Commands } from "./ai/Commands"
import { ConversationList, keyOf } from "./ai/ConversationList"
import { COLUMN, type Doing, handOver, Log } from "./ai/Log"
import { Sides } from "./ai/Sides"
import { Exact, Reply } from "./ai/Text"
import { useRoom } from "./room"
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
  const conversations = useConversations()
  const startOver = (event: MouseEvent) => {
    handOver(event)
    conversations.start()
  }
  const control = useControl()
  const { width } = useRoom()
  const commandCount = useCommandCount()
  const [query, setQuery] = useState("")
  const search = useRef<HTMLInputElement>(null)
  const tool = useRef<HTMLDivElement>(null)
  const message = () => tool.current?.querySelector<HTMLElement>("[data-message]")
  const open = (next: Assistant) => {
    conversations.open(next)
    // A click in the list leaves the keyboard in the terminal.
    if (tool.current?.contains(document.activeElement)) message()?.focus()
  }
  const remove = async (gone: Assistant) => {
    const before = document.activeElement
    await conversations.remove(gone)
    if (before instanceof HTMLElement && tool.current?.contains(before)) before.focus()
  }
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
    <div ref={tool} className="contents" onKeyDown={onKeyDown}>
      <ToolHeader title="AI" detail={title ? `Working in ${title}` : "No terminal open"}>
        {connected && width !== "wide" && <ConversationsButton />}
        <Button variant="ghost" size="icon" aria-label="New conversation" title="New conversation" disabled={empty} onClick={startOver}>
          <Plus />
        </Button>
      </ToolHeader>
      {connected ? (
        <Sides conversations={<ConversationList search={search} query={query} onQuery={setQuery} onOpen={open} onRemove={(gone) => void remove(gone)} />} commands={<OwnCommands />} count={commandCount}>
          {empty ? <Welcome /> : <Entries key={keyOf(assistant)} />}
          <Elsewhere />
          {width !== "compact" && <Reads title={title} />}
          <Composer takesKeys={atOpening} />
        </Sides>
      ) : (
        <Connect />
      )}
    </div>
  )
}

const RAN: StepState[] = ["running", "done", "failed", "left", "perhapsLeft"]
const ranOf = (entries: Entry[]) => entries.filter((entry): entry is Extract<Entry, { type: "step" }> => entry.type === "step" && entry.ran !== undefined && RAN.includes(entry.state))
const NOTES: Partial<Record<StepState, string>> = { left: "Still running", perhapsLeft: "May still be running", failed: "Not run" }
const useCommandCount = () => useConversation(({ entries }) => ranOf(entries).length)

function OwnCommands() {
  const entries = useConversation((state) => state.entries)
  const open = useApp((state) => Object.keys(state.panes).join(" ")).split(" ")
  const commands: Command[] = ranOf(entries).map(({ id, state, ran }) => {
    const note = ran!.code === null && !open.includes(ran!.pane) ? "Terminal closed" : NOTES[state]
    return { id, command: ran!.command, where: ran!.where, running: state === "running", note, code: ran!.code, output: ran!.output }
  })
  return <Commands commands={commands} />
}

/** The list behind a button, where there is no room for it beside the conversation. */
function ConversationsButton() {
  const conversations = useConversations()
  const [panel, button] = usePanel()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const search = useRef<HTMLInputElement>(null)
  const before = useRef<Element | null>(null)
  const opened = useRef(false)
  /** A question takes the list's place, and has the keyboard. */
  const asking = useRef(false)
  const medium = useRoom().width === "medium"
  const message = () => panel?.querySelector<HTMLElement>("[data-message]")
  const change = (next: boolean) => {
    if (next) {
      before.current = document.activeElement
      opened.current = false
      asking.current = false
      setQuery("")
    }
    setOpen(next)
  }
  const finalFocus = () => (asking.current ? false : opened.current ? (message() ?? true) : before.current instanceof HTMLElement && before.current !== document.body ? before.current : true)
  // At wide the column takes its place, and the keyboard mustn't go with it.
  const isOpen = useRef(open)
  isOpen.current = open
  const own = useRef<HTMLButtonElement>(null)
  useLayoutEffect(
    () => () => {
      const at = own.current
      if (isOpen.current || document.activeElement === at) queueMicrotask(() => at && !at.isConnected && document.querySelector<HTMLElement>("[data-tool] [data-message]")?.focus())
    },
    [],
  )
  return (
    <Popover.Root open={open} onOpenChange={change}>
      <Popover.Trigger
        ref={(at: HTMLButtonElement | null) => {
          button(at)
          if (at) own.current = at
        }}
        render={<Button variant="ghost" size={medium ? "row" : "icon"} aria-label="Conversations" title="Conversations" />}>
        <MessagesSquare />
        {medium && "Conversations"}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner {...placement} side="bottom" align="end" collisionBoundary={panel} className="z-50">
          <Popover.Popup aria-label="Conversations" initialFocus={search} finalFocus={finalFocus} className={cn(popupClass, "flex max-h-96 w-80 flex-col px-0")}>
            <ConversationList
              search={search}
              query={query}
              onQuery={setQuery}
              onOpen={(next) => {
                opened.current = true
                conversations.open(next)
                setOpen(false)
              }}
              onRemove={(gone) => {
                const from = before.current
                asking.current = true
                setOpen(false)
                // Back to the list afterwards, and from there to where the keyboard was before it.
                void conversations.remove(gone).then(() => {
                  change(true)
                  before.current = from
                })
              }}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/** A reply that runs or waits in a conversation that isn't the one in view. */
function Elsewhere() {
  const conversations = useConversations()
  const { list, shown } = useStore(conversations.store)
  const other = list.find((assistant) => assistant !== shown && assistant.store.getState().running)
  if (!other) return null
  const state = other.store.getState()
  const title = titleOf(state.entries)
  return (
    <div className="shrink-0 px-4 pb-2">
      <div className={cn(COLUMN, "flex items-center gap-2 text-caption text-muted-foreground")}>
        {isWaiting(state) && <span className="size-2 shrink-0 rounded-full bg-peach" />}
        <p role="status" title={title} className="min-w-0 flex-1 wrap-anywhere">
          {isWaiting(state) ? `“${short(title)}” is waiting for you.` : `A reply is still running in “${short(title)}”.`}
        </p>
        <Button variant="outline" size="row" className="shrink-0" onClick={(event) => (handOver(event), conversations.open(other))}>
          Go to it
        </Button>
      </div>
    </div>
  )
}

const short = (title: string) => ([...title].length > 40 ? `${[...title].slice(0, 39).join("")}…` : title)

/** What it sees without a yes, and the way to say no to that. */
function Reads({ title }: { title: string | null }) {
  const conversations = useConversations()
  const mode = useConversation((state) => state.mode)
  const asks = useConversation((state) => state.askReads)
  const full = mode === "full"
  if (!full && !asks && title === null) return null
  const set = (askReads: boolean) => (event: MouseEvent) => {
    handOver(event)
    conversations.setAskReads(askReads)
  }
  return (
    <div className="shrink-0 px-4 pb-1.5">
      <div className={cn(COLUMN, "flex h-mini items-center gap-1 text-caption text-muted-foreground")}>
        <p title={!full && !asks ? title! : undefined} className="min-w-0 truncate">
          {full ? "Reads and acts in every terminal without asking" : asks ? "Asks before reading any terminal" : <>Reads without asking: <bdi>{title}</bdi></>}
        </p>
        {!full &&
          (asks ? (
            <Button variant="ghost" size="mini" className="w-auto shrink-0 px-2 text-caption" onClick={set(false)}>
              Stop asking
            </Button>
          ) : (
            <Button variant="ghost" size="mini" className="shrink-0" aria-label="Ask before reading this terminal" title="Ask before reading this terminal" onClick={set(true)}>
              <X />
            </Button>
          ))}
      </div>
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
  return (
    <Start>
      <div>
        <p className="text-ui">Ask about your terminal, or say what to do.</p>
        <p className="mt-1 text-caption text-muted-foreground">
          It reads a terminal only when it needs to. Everything it reads or does is listed here, with the exact text that was shared.
        </p>
      </div>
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
      return <p dir="auto" className="ml-auto w-fit max-w-[88%] rounded-lg bg-muted px-3 py-2 text-ui wrap-anywhere whitespace-pre-wrap">{entry.text}</p>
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
  const conversations = useConversations()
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
            <SmallChoice label="Mode" value={mode} options={MODES} attention={mode === "full"} onChange={(next) => conversations.setMode(next)} />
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
