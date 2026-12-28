import { Check, ChevronRight, CircleSlash, LoaderCircle, Square, X } from "lucide-react"
import { useState } from "react"
import { diffLines, visible } from "@/ai/diff"
import type { Diff, ToolItem } from "@/ai/session"
import { toolWords } from "@/ai/shown"
import { cn } from "@/lib/utils"
import { useApp } from "../../context"
import { Exact } from "./Text"

const MARK = { same: " ", removed: "-", added: "+" }

export function DiffView({ diff }: { diff: Diff }) {
  const { lines } = diffLines(diff.before, diff.after)
  return (
    <pre className="max-h-60 overflow-y-auto rounded-sm bg-muted py-2 font-mono text-meta">
      {lines.map((line, at) =>
        line.type === "gap" ? (
          <span key={at} className="block px-2 text-muted-foreground">
            ⋯
          </span>
        ) : (
          <span
            key={at}
            className={cn("flex px-2", line.type === "added" && "bg-success/15", line.type === "removed" && "bg-destructive/15")}
          >
            <span className="w-4 shrink-0">{MARK[line.type]}</span>
            <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">{visible(line.text)}</span>
          </span>
        ),
      )}
    </pre>
  )
}

function counts(diffs: Diff[]) {
  let added = 0
  let removed = 0
  for (const diff of diffs) {
    const found = diffLines(diff.before, diff.after)
    added += found.added
    removed += found.removed
  }
  return `+${added} -${removed}`
}

/** `over` means the turn it belongs to has ended, so nothing of it is still running. */
export function ToolRow({ tool, folder, waiting, over }: { tool: ToolItem; folder: string; waiting: boolean; over: boolean }) {
  const [open, setOpen] = useState(false)
  const home = useApp((state) => state.home)
  const { verb, what, outside } = toolWords(tool, folder, home)
  const unfinished = tool.status === "pending" || tool.status === "in_progress"
  const badExit = tool.exit !== null && tool.exit !== 0
  const state =
    waiting ? { word: "Waiting for you", icon: null }
    : tool.ended === "refused" && tool.status !== "completed" ? { word: tool.title === "question" ? "Not answered" : "You said no", icon: <CircleSlash /> }
    : tool.ended === "stopped" && tool.status !== "completed" ? { word: "Stopped", icon: <Square className="fill-current" /> }
    : unfinished && over ? { word: "Not finished", icon: <Square className="fill-current" /> }
    : unfinished ? { word: "Running", icon: <LoaderCircle className="animate-spin" /> }
    : tool.status === "failed" ? { word: "Failed", icon: <X className="text-destructive-text" /> }
    : badExit ? { word: `Ended with code ${tool.exit}`, icon: <X className="text-destructive-text" /> }
    : { word: "Done", icon: <Check /> }
  const command = tool.kind === "execute" ? what : ""
  // A diff says what an edit did.
  const output = tool.diffs.length && tool.status !== "failed" ? "" : tool.output
  const more = Boolean(command || tool.diffs.length || output)
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={more ? open : undefined}
        disabled={!more}
        onClick={() => setOpen(!open)}
        className="flex h-mini w-full items-center gap-2 rounded-xs text-left text-caption text-muted-foreground enabled:hover:text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0"
      >
        {state.icon}
        <span className="min-w-0 truncate">
          {verb}
          <span className="font-mono text-meta"> {visible(what.split("\n")[0])}</span>
        </span>
        {tool.diffs.length > 0 && <span className="shrink-0 font-mono text-meta">{counts(tool.diffs)}</span>}
        {outside && <span className="shrink-0">outside the project</span>}
        <span className={cn("shrink-0", ["Running", "Done"].includes(state.word) && "sr-only")}>{state.word}</span>
        {more && <ChevronRight className={cn("ml-auto transition-transform", open && "rotate-90")} />}
      </button>
      {open && command && <Exact text={visible(command)} />}
      {open && tool.diffs.map((diff, at) => <DiffView key={at} diff={diff} />)}
      {open && output && <Exact text={visible(output)} />}
    </div>
  )
}
