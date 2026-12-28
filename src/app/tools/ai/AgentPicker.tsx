import { Folder } from "lucide-react"
import { type FormEvent, type ReactNode, useState } from "react"
import { useStore } from "zustand"
import { OPENCODE } from "@/ai/agents"
import type { Chats } from "@/ai/chats"
import type { AgentSession } from "@/ai/session"
import { atHome } from "@/ai/shown"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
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

/** The home folder of the machine the agent is on. */
export function useHome(agent: AgentSession): string {
  const here = useApp((state) => state.home)
  const there = useStore(useAgentChats().store, (state) => state.home)
  return agent.server === null ? here : there
}

/** A server's folder is named by the user, never guessed. */
export function ServerStart() {
  const chats = useAgentChats()
  const choosing = useStore(chats.store, (state) => state.choosing)
  const before = useStore(chats.store, (state) => state.agent !== null)
  const [path, setPath] = useState(choosing?.folder ?? "")
  const [asking, setAsking] = useState(false)
  if (!choosing) return null
  const { name } = choosing.server
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setAsking(true)
    await chats.chooseOn(path)
    setAsking(false)
  }
  return (
    <Start>
      <div>
        <p className="text-ui">{OPENCODE.name} works on the files in one folder.</p>
        <p className="mt-1 text-caption text-muted-foreground">It runs on {name}, over the connection of its tab, and reads, edits and runs commands there.</p>
      </div>
      <form onSubmit={(event) => void submit(event)} className="flex w-full flex-col gap-2 rounded-lg border p-3 text-left">
        <label htmlFor="agent-folder" className="text-label">
          Folder on {name}
        </label>
        <Input id="agent-folder" autoFocus spellCheck={false} placeholder="~/projects/…" value={path} onChange={(event) => setPath(event.target.value)} className="font-mono text-meta" />
        {choosing.problem && (
          <p role="alert" className="text-caption wrap-anywhere">
            {choosing.problem}
          </p>
        )}
        <Button type="submit" size="row" disabled={asking || !path.trim()}>
          Start there
        </Button>
      </form>
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="ghost" size="row" onClick={() => chats.open(chats.localFolder())}>
          This computer instead
        </Button>
        {before && (
          <Button variant="ghost" size="row" onClick={() => chats.cancelChoosing()}>
            Back to the conversation
          </Button>
        )}
      </div>
    </Start>
  )
}

export function AgentStart({ agent }: { agent: AgentSession }) {
  const chats = useAgentChats()
  const home = useHome(agent)
  // Offers the server of the terminal in use, when the conversation isn't on it.
  const other = useApp(() => chats.serverInUse()?.name ?? null)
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
          <span className="min-w-0 truncate text-caption text-muted-foreground">On {agent.server ?? "this computer"}</span>
          <Button variant="outline" size="row" onClick={() => void chats.chooseFolder()}>
            Change folder
          </Button>
        </div>
      </div>
      {other !== null && other !== agent.server && (
        <Button variant="ghost" size="row" onClick={() => chats.openHere()}>
          Work on {other} instead
        </Button>
      )}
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
