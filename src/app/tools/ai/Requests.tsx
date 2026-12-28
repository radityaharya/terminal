import { type MouseEvent, useEffect, useRef, useState } from "react"
import { useStore } from "zustand"
import { visible } from "@/ai/diff"
import type { AgentSession, Field, Request } from "@/ai/session"
import { toolWords } from "@/ai/shown"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { cn } from "@/lib/utils"
import { useApp } from "../../context"
import { isAllowKey, isInSight } from "../allow"
import { handOver } from "./Log"
import { Exact } from "./Text"
import { DiffView } from "./ToolRow"

type Permission = Extract<Request, { type: "permission" }>
type Question = Extract<Request, { type: "question" }>

const WORDS: Record<string, string> = { allow_once: "Allow once", allow_always: "Always allow", reject_once: "Refuse" }

const card = "flex flex-col gap-3 rounded-lg border border-input bg-card p-3"

/** `first` is the one Ctrl+Enter answers. */
export function PermissionCard({ agent, request, first }: { agent: AgentSession; request: Permission; first: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  // With a message written, the same press may be meant to send it.
  const writing = useStore(agent.store, (state) => state.draft.trim() !== "")
  const once = request.options.find((option) => option.kind === "allow_once")
  const keys = first && !writing && once !== undefined
  const home = useApp((state) => state.home)
  const { verb, what, outside } = toolWords(request.tool, agent.folder, home)
  const choose = (id: string) => (event: MouseEvent) => {
    handOver(event)
    agent.choose(request.id, id)
  }
  useEffect(() => {
    if (!keys || !once) return
    const tool = box.current?.closest<HTMLElement>("[data-tool]")
    // Only here and not in the whole window, so that nothing typed in the terminal can allow it.
    const onKeyDown = (event: KeyboardEvent) => {
      const list = box.current?.closest("[role=log]")
      if (!box.current || !list || !isAllowKey(event)) return
      event.preventDefault()
      event.stopPropagation()
      if (!isInSight(box.current.getBoundingClientRect(), list.getBoundingClientRect())) return box.current.scrollIntoView({ block: "end" })
      if (box.current.contains(document.activeElement)) tool?.querySelector<HTMLElement>("[data-message]")?.focus()
      agent.choose(request.id, once.id)
    }
    tool?.addEventListener("keydown", onKeyDown)
    return () => tool?.removeEventListener("keydown", onKeyDown)
  }, [agent, request.id, keys])
  return (
    <div ref={box} role="group" aria-label={`${verb} ${what}`} className={card}>
      <p className="text-label">
        {verb === "Run" ? "Run this command?" : `${verb}: allow it?`}
        {outside && <span className="font-normal text-muted-foreground"> Outside the project.</span>}
      </p>
      <Exact text={visible(what)} />
      {request.tool.diffs.map((diff, at) => (
        <DiffView key={at} diff={diff} />
      ))}
      <div className="flex flex-wrap items-center gap-2">
        {request.options.map((option) => (
          <Button
            key={option.id}
            variant={option === once && first ? "brand" : "outline"}
            size="row"
            aria-keyshortcuts={option === once && keys ? "Control+Enter" : undefined}
            className={option === once && keys ? "pr-1.5" : undefined}
            onClick={choose(option.id)}
          >
            {WORDS[option.kind] ?? option.name}
            {option === once && keys && <Kbd keys="Ctrl+Enter" />}
          </Button>
        ))}
      </div>
      <p className="text-caption text-muted-foreground">
        {request.options.some((option) => option.kind === "allow_always") && `${agent.agent.always} `}
        Refusing ends this turn.
      </p>
    </div>
  )
}

type Answers = Record<string, string | string[] | boolean>

const mark = "size-3.5 shrink-0 appearance-none border border-muted-foreground checked:border-foreground focus-visible:outline-2 focus-visible:outline-ring"

const input = "h-8 w-full shrink-0 rounded-sm border border-input bg-transparent px-2 text-ui outline-none select-text focus-visible:border-ring"

function FieldInput({ field, answers, set }: { field: Field; answers: Answers; set(key: string, value: string | string[] | boolean): void }) {
  const chosen = answers[field.key]
  const own = field.custom ? String(answers[field.custom] ?? "") : ""
  const toggle = (value: string) => {
    const now = Array.isArray(chosen) ? chosen : []
    set(field.key, now.includes(value) ? now.filter((other) => other !== value) : [...now, value])
  }
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-ui wrap-anywhere">{visible(field.detail || field.title)}</legend>
      {field.choices.map((choice) => (
        <label key={choice.value} className="flex items-start gap-2 text-ui">
          <input
            type={field.type === "many" ? "checkbox" : "radio"}
            name={field.key}
            className={cn(mark, "mt-1", field.type === "many" ? "rounded-xs checked:bg-foreground" : "rounded-full checked:border-4")}
            checked={field.type === "many" ? Array.isArray(chosen) && chosen.includes(choice.value) : chosen === choice.value}
            onChange={() => (field.type === "many" ? toggle(choice.value) : (set(field.key, choice.value), field.custom && set(field.custom, "")))}
          />
          <span className="min-w-0 wrap-anywhere">
            {visible(choice.label)}
            {choice.detail && <span className="block text-caption text-muted-foreground">{visible(choice.detail)}</span>}
          </span>
        </label>
      ))}
      {field.type === "yes" && (
        <label className="flex items-center gap-2 text-ui">
          <input type="checkbox" className={cn(mark, "rounded-xs checked:bg-foreground")} checked={chosen === true} onChange={(event) => set(field.key, event.target.checked)} />
          Yes
        </label>
      )}
      {(field.type === "text" || field.custom) && (
        <input
          aria-label={field.custom ? `Your own answer: ${field.title}` : field.title}
          placeholder={field.custom ? "Or your own answer" : "Your answer"}
          className={input}
          value={field.custom ? own : String(chosen ?? "")}
          onChange={(event) => {
            set(field.custom ?? field.key, event.target.value)
            if (field.custom && field.type === "one") set(field.key, "")
          }}
        />
      )}
    </fieldset>
  )
}

export function QuestionCard({ agent, request }: { agent: AgentSession; request: Question }) {
  const [answers, setAnswers] = useState<Answers>({})
  const set = (key: string, value: string | string[] | boolean) => setAnswers((now) => ({ ...now, [key]: value }))
  const given = Object.fromEntries(Object.entries(answers).filter(([, value]) => value !== "" && !(Array.isArray(value) && value.length === 0)))
  return (
    <form
      aria-label="Question"
      className={card}
      onSubmit={(event) => {
        event.preventDefault()
        if (Object.keys(given).length > 0) agent.reply(request.id, given)
      }}
    >
      <p className="text-label">{agent.agent.name} asks</p>
      {request.fields.map((field) => (
        <FieldInput key={field.key} field={field} answers={answers} set={set} />
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="brand" size="row" disabled={Object.keys(given).length === 0} onClick={handOver}>
          Answer
        </Button>
        <Button type="button" variant="outline" size="row" onClick={(event) => (handOver(event), agent.reply(request.id, null))}>
          Don’t answer
        </Button>
      </div>
    </form>
  )
}
