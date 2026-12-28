import { ArrowDown, ArrowUp, Check, ChevronRight, CircleSlash, Copy, LoaderCircle, Plus, Square, TextCursorInput, Undo2, X } from "lucide-react"
import { isValidElement, type KeyboardEvent, memo, type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import Markdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import { useStore } from "zustand"
import type { Assistant, Conversation, Entry, Mode, StepState } from "@/ai/assistant"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { paneTitle } from "@/control/store"
import { cn } from "@/lib/utils"
import { useApp, useAssistant, useControl } from "../context"
import { EmptyState } from "../EmptyState"
import { EffortMenu, ModelMenu, SmallChoice } from "./AiMenus"
import { isAllowKey, isInSight } from "./allow"
import { ToolHeader } from "./ToolRail"

/** For a button that goes away or can't be used once it is pressed: the keyboard moves on to the message field. */
function handOver({ currentTarget }: { currentTarget: Element }) {
  if (document.activeElement === currentTarget) currentTarget.closest("[data-tool]")?.querySelector("textarea")?.focus()
}

function useConversation<T>(select: (state: Conversation) => T): T {
  return useStore(useAssistant().store, select)
}

export default function AiTool() {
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
    <EmptyState title="No model server yet" detail="Any server with an OpenAI-compatible API works. Nothing is sent before you ask something.">
      <Button onClick={() => control.openSettings("ai")}>Set up a server</Button>
    </EmptyState>
  )
}

/** Lines stay short enough to read when the panel is expanded. */
const COLUMN = "mx-auto w-full max-w-2xl"

function Welcome() {
  const assistant = useAssistant()
  const previous = useConversation((state) => state.previous !== null)
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-end px-4 pb-4">
      <div className={COLUMN}>
        {previous && (
          <Button variant="outline" size="row" onClick={(event) => (handOver(event), assistant.bringBack())} className="mb-4">
            <Undo2 />
            Bring back the last conversation
          </Button>
        )}
        <p className="text-ui">Ask about your terminal, or say what to do.</p>
        <p className="mt-1 text-caption text-muted-foreground">
          It reads a terminal only when it needs to. Everything it reads or does is listed here, with the exact text that was shared.
        </p>
      </div>
    </div>
  )
}

/** Text being selected must not move away under the pointer. */
const isSelecting = (list: Element) => {
  const selection = getSelection()
  return selection?.type === "Range" && list.contains(selection.anchorNode)
}

const isAtEnd = (list: Element) => list.scrollHeight - list.scrollTop - list.clientHeight < 4

/** What to say while a reply runs. A step in view says it by itself, and arriving text shows that something happens. */
function doingNow(last: Entry | undefined, away: boolean): { word: string; turns: boolean } | null {
  if (last?.type === "reply") return { word: "Writing", turns: false }
  if (last?.type !== "step" || (last.state !== "waiting" && last.state !== "running")) return { word: "Working", turns: true }
  if (!away) return null
  return last.state === "waiting" ? { word: "Waiting for you", turns: false } : { word: "Working", turns: true }
}

/** Where someone had scrolled up to, and the steps they opened, for when the sidebar is back. */
const places = new WeakMap<Assistant, { asked: number | undefined; id: string; top: number }>()
const opened = new WeakMap<Assistant, Set<number>>()
const lastAsked = (entries: Entry[]) => entries.findLast((entry) => entry.type === "user")?.id

function Entries() {
  const assistant = useAssistant()
  const entries = useConversation((state) => state.entries)
  const running = useConversation((state) => state.running)
  const list = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  // Stays at the end while it grows, until the user scrolls up.
  const following = useRef(true)
  const [away, setAway] = useState(false)
  useLayoutEffect(() => {
    if (!list.current || !content.current) return
    const observer = new ResizeObserver(() => {
      if (!list.current) return
      const follows = following.current && !isSelecting(list.current)
      if (follows) list.current.scrollTop = list.current.scrollHeight
      setAway(!follows && !isAtEnd(list.current))
    })
    observer.observe(list.current)
    observer.observe(content.current)
    return () => observer.disconnect()
  }, [])
  // From the message field too, as nothing else scrolls the conversation without the pointer.
  useEffect(() => {
    const tool = list.current?.closest<HTMLElement>("[data-tool]")
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const turn = event.key === "PageUp" ? -1 : event.key === "PageDown" ? 1 : 0
      const field = event.target instanceof HTMLTextAreaElement ? event.target : null
      const held = event.ctrlKey || event.shiftKey || event.altKey || event.metaKey
      // A message long enough to scroll keeps these for itself.
      if (!turn || held || !list.current || (field && field.scrollHeight > field.clientHeight)) return
      event.preventDefault()
      if (turn < 0) following.current = false
      list.current.scrollTop += turn * (list.current.clientHeight - 40)
    }
    tool?.addEventListener("keydown", onKeyDown)
    return () => tool?.removeEventListener("keydown", onKeyDown)
  }, [])
  // Someone who sends a message wants to see it and its answer, wherever they had scrolled to.
  const asked = lastAsked(entries)
  const goToEnd = () => {
    following.current = true
    setAway(false)
    if (!list.current) return
    if (isSelecting(list.current)) getSelection()?.removeAllRanges()
    list.current.scrollTop = list.current.scrollHeight
  }
  useLayoutEffect(() => {
    const place = places.get(assistant)
    const at = list.current
    const entry = place && place.asked === asked && at?.querySelector(`[data-entry="${place.id}"]`)
    if (!at || !entry) return goToEnd()
    following.current = false
    setAway(true)
    at.scrollTop += entry.getBoundingClientRect().top - at.getBoundingClientRect().top - place.top
  }, [asked])
  useLayoutEffect(() => {
    const at = list.current
    return () => {
      if (!at) return
      const { top } = at.getBoundingClientRect()
      const first = !following.current && [...at.querySelectorAll<HTMLElement>("[data-entry]")].find((entry) => entry.getBoundingClientRect().bottom > top)
      if (!first) return void places.delete(assistant)
      places.set(assistant, { asked: lastAsked(assistant.store.getState().entries), id: first.dataset.entry!, top: first.getBoundingClientRect().top - top })
    }
  }, [])
  const last = entries.at(-1)
  const doing = running ? doingNow(last, away) : null
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={list}
        role="log"
        aria-label="Conversation"
        // While its text is selected the keyboard is here, so the keys of the sidebar go on working.
        tabIndex={-1}
        onScroll={({ currentTarget: at }) => {
          if (isAtEnd(at)) following.current = true
          setAway(!following.current)
        }}
        // Only the user's own scrolling counts: the list also moves when an entry changes its size.
        onWheel={({ currentTarget: at, deltaY }) => {
          if (deltaY < 0 && at.scrollTop > 0) following.current = false
        }}
        onPointerDown={({ currentTarget: at, nativeEvent }) => {
          if (nativeEvent.target === at && nativeEvent.offsetX >= at.clientWidth) following.current = false
        }}
        className="soft-edges min-h-0 flex-1 overflow-y-scroll pr-2 pl-4 outline-none select-text"
      >
        <div ref={content} className={cn(COLUMN, "flex flex-col gap-3 pt-4 pb-2")}>
          {entries.map((entry) => (
            // Entries out of view are neither laid out nor painted.
            <div key={entry.id} data-entry={entry.id} className="shrink-0 [contain-intrinsic-size:auto_60px] [content-visibility:auto]">
              <EntryView entry={entry} />
            </div>
          ))}
        </div>
      </div>
      {/* Always there, so nothing moves when something shows in it. */}
      <div className="shrink-0 px-4">
        <div className={cn(COLUMN, "flex h-8 items-center justify-between")}>
          <p role="status" className="flex items-center gap-2 text-caption text-muted-foreground">
            {doing?.turns && <LoaderCircle className="size-3.5 animate-spin" />}
            {doing?.word}
          </p>
          {away && (
            <Button variant="ghost" size="mini" aria-label="Go to the end" title="Go to the end" onClick={(event) => (handOver(event), goToEnd())}>
              <ArrowDown />
            </Button>
          )}
        </div>
      </div>
    </div>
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

const MARKDOWN: Components = {
  h1: ({ children }) => <p className="font-medium">{children}</p>,
  h2: ({ children }) => <p className="font-medium">{children}</p>,
  h3: ({ children }) => <p className="font-medium">{children}</p>,
  h4: ({ children }) => <p className="font-medium">{children}</p>,
  ul: ({ children }) => <ul className="flex list-disc flex-col gap-1 pl-5">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="flex list-decimal flex-col gap-1 pl-5">
      {children}
    </ol>
  ),
  code: ({ children }) => <code className="font-mono text-meta">{children}</code>,
  pre: ({ children }) => <Code>{children}</Code>,
  blockquote: ({ children }) => <blockquote className="border-l pl-3 text-muted-foreground">{children}</blockquote>,
  hr: () => <hr />,
  table: ({ children }) => (
    <div className="overflow-x-auto wrap-normal">
      <table className="text-left">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b py-1 pr-4 font-medium">{children}</th>,
  td: ({ children }) => <td className="border-b py-1 pr-4 align-top">{children}</td>,
  // Loading one would tell its server that the reply was read.
  img: ({ alt }) => <span className="text-muted-foreground">{alt || "An image"}</span>,
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
}
const PLUGINS = [remarkGfm]

/** Code in another language, or a recorded session, means nothing at a prompt. */
function isForShell(code: ReactNode): boolean {
  const language = isValidElement<{ className?: string }>(code) ? /language-(\S+)/.exec(code.props.className ?? "")?.[1] : undefined
  return language === undefined || ["bash", "sh", "zsh", "shell"].includes(language)
}

function Code({ children }: { children?: ReactNode }) {
  const control = useControl()
  const assistant = useAssistant()
  // Half a command may still be on its way.
  const running = useConversation((state) => state.running)
  const put = async () => {
    const result = await assistant.putAtPrompt(code.current?.textContent ?? "")
    if (result.ok) control.showTerminal()
    else control.notify(result.error.message, result.error.code === "failed" ? "error" : "plain")
  }
  const code = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    // Without the last line break, which would run a command as soon as it is pasted.
    const result = await control.copyText(code.current?.textContent?.trimEnd() ?? "")
    control.report(result)
    setCopied(result.ok)
  }
  const name = copied ? "Copied" : "Copy"
  return (
    <div className="flex items-start rounded-lg bg-muted">
      <pre ref={code} className="min-w-0 flex-1 py-3 pl-3 font-mono text-meta whitespace-pre-wrap">
        {children}
      </pre>
      <div className="flex gap-1 p-2.25">
        {isForShell(children) && (
          <Button
            variant="ghost"
            size="mini"
            aria-label="Put at the prompt"
            title="Put at the prompt, without running it"
            disabled={running}
            // The second click of a double click would put it there twice.
            onClick={({ detail }) => detail < 2 && void put()}
            // On release, as the terminal gets the keyboard and a held Enter would run it there.
            onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
            onKeyUp={(event) => event.key === "Enter" && void put()}
          >
            <TextCursorInput />
          </Button>
        )}
        <Button variant="ghost" size="mini" aria-label={name} title={name} onClick={copy} onMouseLeave={() => setCopied(false)} onBlur={() => setCopied(false)}>
          {copied ? <Check /> : <Copy />}
        </Button>
      </div>
    </div>
  )
}

function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const control = useControl()
  return (
    <a
      href={href}
      title={href}
      onClick={(event) => {
        event.preventDefault()
        if (href) void control.openLink(href).then((result) => control.report(result))
      }}
      className="text-brand-text underline underline-offset-2"
    >
      {children}
    </a>
  )
}

const Reply = ({ text }: { text: string }) => (
  <div className="flex flex-col gap-2 text-ui wrap-anywhere">
    <Markdown remarkPlugins={PLUGINS} components={MARKDOWN}>
      {text}
    </Markdown>
  </div>
)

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

const Exact = ({ text }: { text: string }) => (
  <pre className="max-h-60 overflow-auto rounded-sm bg-muted p-2 font-mono text-meta wrap-anywhere whitespace-pre-wrap">{text}</pre>
)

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
