import { Check, Copy, TextCursorInput } from "lucide-react"
import { type MouseEvent, useLayoutEffect, useRef, useState } from "react"
import { visible } from "@/ai/diff"
import { Button } from "@/components/ui/button"
import { useAssistant, useControl } from "../../context"

export type Command = {
  /** The entry of the conversation it stands in. */
  id: number
  command: string
  where: string
  running: boolean
  /** What to say of one that neither runs nor has an exit code. */
  note?: string
  code: number | null
  output: string
}

/** Without the line of the prompt, which only says the command again. */
function lastLines(output: string, command: string) {
  const lines = output.trimEnd().split("\n")
  if (lines[0]?.endsWith(command.split("\n")[0])) lines.shift()
  return lines.slice(-3).join("\n")
}

/** What ran in this conversation, newest last. */
export function Commands({ commands }: { commands: Command[] }) {
  const list = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  useLayoutEffect(() => {
    if (atEnd.current && list.current) list.current.scrollTop = list.current.scrollHeight
  })
  if (commands.length === 0)
    return (
      <div className="px-4 py-3">
        <p className="text-ui">No commands yet</p>
        <p className="mt-1 text-caption text-muted-foreground">Commands the AI runs in this conversation show here.</p>
      </div>
    )
  return (
    <div
      ref={list}
      onScroll={({ currentTarget: at }) => (atEnd.current = at.scrollHeight - at.scrollTop - at.clientHeight < 4)}
      className="soft-edges flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2"
    >
      {commands.map((command) => (
        <Card key={command.id} command={command} />
      ))}
    </div>
  )
}

/** Shows the entry in the conversation beside, without taking the keyboard. */
function goTo(from: Element, id: number) {
  from.closest("[data-tool]")?.querySelector("[role=log]")?.dispatchEvent(new CustomEvent("show-entry", { detail: id }))
}

function Card({ command: { id, command, where, running, note, code, output } }: { command: Command }) {
  const control = useControl()
  const assistant = useAssistant()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    const result = await control.copyText(command.trimEnd())
    control.report(result)
    setCopied(result.ok)
  }
  const put = async () => {
    const result = await assistant.putAtPrompt(command)
    if (result.ok) control.showTerminal()
    else control.notify(result.error.message, result.error.code === "failed" ? "error" : "plain")
  }
  const keep = (event: MouseEvent) => event.preventDefault()
  const last = lastLines(output, command)
  return (
    <div className="flex shrink-0 flex-col gap-1.5 rounded-lg border p-2 [contain-intrinsic-size:auto_100px] [content-visibility:auto]">
      <button type="button" title={command} onMouseDown={keep} onClick={({ currentTarget }) => goTo(currentTarget, id)} className="min-h-mini rounded-xs text-left font-mono text-meta">
        <span dir="auto" className="line-clamp-2 wrap-anywhere">
          {visible(command)}
        </span>
      </button>
      <p className="flex min-w-0 gap-1 text-caption text-muted-foreground">
        <span dir="auto" title={where} className="truncate">
          {where}
        </span>
        {running || note ? <span className="shrink-0">· {running ? "Running" : note}</span> : code !== null && <span className="shrink-0">· <span className={code ? "text-destructive-text" : undefined}>Ended with code {code}</span></span>}
      </p>
      {last && <pre dir="ltr" className="overflow-hidden rounded-sm bg-muted px-2 py-1 font-mono text-meta text-ellipsis whitespace-pre">{visible(last)}</pre>}
      <div className="flex flex-wrap items-center gap-1">
        <Button variant="outline" size="mini" className="w-auto px-2 text-caption" onMouseDown={keep} onClick={({ currentTarget }) => goTo(currentTarget, id)}>
          Go to it
        </Button>
        <Button variant="ghost" size="mini" aria-label={copied ? "Copied" : "Copy"} title={copied ? "Copied" : "Copy"} onMouseDown={keep} onClick={copy} onMouseLeave={() => setCopied(false)} onBlur={() => setCopied(false)}>
          {copied ? <Check /> : <Copy />}
        </Button>
        <Button
          variant="ghost"
          size="mini"
          aria-label="Put at the prompt"
          title="Put at the prompt, without running it"
          // The second click of a double click would put it there twice.
          onClick={({ detail }) => detail < 2 && void put()}
          // On release, as the terminal gets the keyboard and a held Enter would run it there.
          onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
          onKeyUp={(event) => event.key === "Enter" && void put()}
        >
          <TextCursorInput />
        </Button>
      </div>
    </div>
  )
}
