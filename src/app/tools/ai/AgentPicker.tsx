import { Folder } from "lucide-react"
import type { ReactNode } from "react"
import { useStore } from "zustand"
import { OPENCODE } from "@/ai/agents"
import type { Chats } from "@/ai/chats"
import type { AgentSession } from "@/ai/session"
import { atHome } from "@/ai/shown"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useAgentChats, useApp } from "../../context"
import { handOver } from "./Log"

const AGENTS: { value: Chats["shown"]; label: string }[] = [
  { value: "app", label: "This app" },
  { value: "agent", label: OPENCODE.name },
]

/** An empty conversation: who to talk to, and what goes with that. */
export function Start({ children }: { children: ReactNode }) {
  const chats = useAgentChats()
  const shown = useStore(chats.store, (state) => state.shown)
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="m-auto flex w-full max-w-sm flex-col items-center gap-4 px-4 py-5 text-center">
        <div role="group" aria-label="Who to talk to" className="flex gap-1 rounded-lg bg-muted p-1">
          {AGENTS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={shown === value}
              onClick={() => chats.show(value)}
              className={cn("h-8 rounded-md px-4 text-label text-muted-foreground transition-colors hover:text-foreground", shown === value && "bg-card text-foreground shadow-sm")}
            >
              {label}
            </button>
          ))}
        </div>
        {children}
      </div>
    </div>
  )
}

export function AgentStart({ agent }: { agent: AgentSession }) {
  const chats = useAgentChats()
  const home = useApp((state) => state.home)
  const phase = useStore(agent.store, (state) => state.phase)
  const earlier = useStore(agent.store, (state) => state.earlier)
  const noUndo = useStore(agent.store, (state) => state.noUndo)
  return (
    <Start>
      <div>
        <p className="text-ui">{OPENCODE.name} works on the files in one folder.</p>
        <p className="mt-1 text-caption text-muted-foreground">It reads, edits and runs commands there on your behalf, by its own settings on what to ask you first.</p>
      </div>
      <div className="flex w-full flex-col gap-2 rounded-lg border p-3 text-left">
        <p className="flex items-start gap-2 text-ui">
          <Folder className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 font-mono text-meta wrap-anywhere">{atHome(agent.folder, home)}</span>
        </p>
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-muted-foreground">On this computer</span>
          <Button variant="outline" size="row" onClick={() => void chats.chooseFolder()}>
            Change folder
          </Button>
        </div>
      </div>
      {noUndo !== null && <p className="text-caption text-muted-foreground">Undo isn’t available here: {noUndo}.</p>}
      {phase === "ready" && earlier.length > 0 && (
        <div className="flex w-full flex-col gap-1 text-left">
          <p className="text-caption text-muted-foreground">Earlier in this folder</p>
          {earlier.slice(0, 5).map((item) => (
            <Button key={item.session} variant="ghost" size="row" onClick={(event) => (handOver(event), void agent.resume(item))} className="w-full justify-start">
              <span className="truncate">{item.title}</span>
            </Button>
          ))}
        </div>
      )}
    </Start>
  )
}
