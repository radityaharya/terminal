import { ChevronRight, Undo2 } from "lucide-react"
import { useState } from "react"
import { useStore } from "zustand"
import { diffLines, visible } from "@/ai/diff"
import type { AgentSession, Change, Turn } from "@/ai/session"
import { atHome } from "@/ai/shown"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useApp } from "../../context"
import { handOver } from "./Log"
import { DiffView } from "./ToolRow"

const WORD = { added: "new", changed: "", removed: "removed" }

function File({ agent, turn, file }: { agent: AgentSession; turn: number; file: Change }) {
  const [open, setOpen] = useState(false)
  const home = useApp((state) => state.home)
  const running = useStore(agent.store, (state) => state.running)
  const diff = file.before !== null && file.after !== null ? { path: file.path, before: file.before, after: file.after } : null
  const count = diff && diffLines(diff.before, diff.after)
  const path = visible(file.outside ? atHome(file.path, home) : file.path)
  return (
    <li className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          title={path}
          onClick={() => setOpen(!open)}
          className="flex h-mini min-w-0 flex-1 items-center gap-1.5 rounded-xs text-left text-caption text-muted-foreground hover:text-foreground"
        >
          <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
          {/* The end of a long path says more than its start. */}
          <span className={cn("truncate font-mono text-meta text-foreground [direction:rtl]", file.undone && "line-through")}>
            <bdi>{path}</bdi>
          </span>
          {WORD[file.kind] && <span className="shrink-0">{WORD[file.kind]}</span>}
          {count && (
            <span className="shrink-0 font-mono text-meta">
              +{count.added} -{count.removed}
            </span>
          )}
        </button>
        {file.undone ? (
          <span role="status" className="shrink-0 text-caption text-muted-foreground">
            Undone
          </span>
        ) : (
          file.undo && (
            <Button variant="outline" size="mini" aria-label={`Undo ${path}`} disabled={running} onClick={(event) => (handOver(event), void agent.undo(turn, file.path))} className="w-auto shrink-0 gap-1.5 px-2 text-caption">
              <Undo2 />
              Undo
            </Button>
          )
        )}
      </div>
      {!file.undo && <p className="pl-5 text-caption text-muted-foreground">{file.outside ? "Outside the project, so it can’t be undone here." : "Not recorded, so it can’t be undone here."}</p>}
      {file.problem && (
        <p role="alert" className="flex items-start gap-2 pl-5 text-caption wrap-anywhere">
          <span className="mt-1 size-2 shrink-0 rounded-full bg-peach" />
          {file.problem}
        </p>
      )}
      {open && (diff ? <DiffView diff={diff} /> : <p className="pl-5 text-caption text-muted-foreground">Its content can’t be shown.</p>)}
    </li>
  )
}

export function Changes({ agent, turn }: { agent: AgentSession; turn: Turn }) {
  const count = turn.files.length
  const file = (file: Change) => <File key={file.path} agent={agent} turn={turn.id} file={file} />
  const others = turn.files.filter((file) => file.unnamed)
  return (
    <section aria-label="Files changed" className="flex flex-col gap-2 rounded-lg border p-3">
      <p className="text-label">{count === 1 ? "1 file changed" : `${count} files changed`} in this turn</p>
      <ul className="flex flex-col gap-2">
        {turn.files.filter((file) => !file.unnamed).map(file)}
      </ul>
      {others.length > 0 && (
        <>
          <p className="text-caption text-muted-foreground">Also changed, by a command or by someone else meanwhile:</p>
          <ul className="flex flex-col gap-2">{others.map(file)}</ul>
        </>
      )}
      <p className="text-caption text-muted-foreground">Not listed: ignored files, nested repositories, very large files, and what a command changed outside the project.</p>
    </section>
  )
}
