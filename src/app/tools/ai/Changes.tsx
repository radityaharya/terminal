import { ChevronRight, SquareArrowOutUpRight, Undo2 } from "lucide-react"
import { useState } from "react"
import { useStore } from "zustand"
import { diffLines, firstChange, visible } from "@/ai/diff"
import type { AgentSession, Change, Turn } from "@/ai/session"
import { atHome } from "@/ai/shown"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useAgentChats } from "../../context"
import { useHome } from "./AgentPicker"
import { handOver } from "./Log"
import { DiffView } from "./ToolRow"

const WORD = { added: "new", changed: "", removed: "removed" }

function File({ agent, turn, file }: { agent: AgentSession; turn: number; file: Change }) {
  const [open, setOpen] = useState(false)
  const chats = useAgentChats()
  const home = useHome(agent)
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
            <span className="shrink-0 tabular-nums text-meta">
              +{count.added} -{count.removed}
            </span>
          )}
        </button>
        {/* One that the turn removed isn't there to be opened, until it is undone. */}
        {(file.kind !== "removed") !== Boolean(file.undone && file.kind !== "changed") && (
          <Button
            variant="ghost"
            size="mini"
            aria-label={`Open ${path}`}
            title="Open in a pane"
            onClick={() => chats.openFile(agent.whole(file.path), diff && !file.undone ? firstChange(diff.before, diff.after) : 1)}
          >
            <SquareArrowOutUpRight />
          </Button>
        )}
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
  const chats = useAgentChats()
  const running = useStore(agent.store, (state) => state.running)
  const undoable = turn.files.filter((file) => file.undo && !file.undone).length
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
      {turn.kept && turn.kept.length > 0 && (
        <p role="status" className="text-caption wrap-anywhere">
          Left as they are: {visible(turn.kept.join(", "))}
        </p>
      )}
      {undoable > 1 && (
        <Button variant="outline" size="row" disabled={running} onClick={(event) => (handOver(event), void chats.undoAll(turn.id))} className="self-start">
          <Undo2 />
          Undo all
        </Button>
      )}
      <p className="text-caption text-muted-foreground">Not listed: ignored files, nested repositories, very large files, and what a command changed outside the project.</p>
    </section>
  )
}
