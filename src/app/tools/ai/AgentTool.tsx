import { Folder, LoaderCircle, Plus, Square } from "lucide-react"
import { type KeyboardEvent, useState } from "react"
import { useStore } from "zustand"
import { useShallow } from "zustand/react/shallow"
import type { Agent, AgentSession, Item, Problem } from "@/ai/session"
import { visible } from "@/ai/diff"
import { atHome, inside, toolWords } from "@/ai/shown"
import { Button } from "@/components/ui/button"
import { fileName, isOn } from "@/control/files"
import { useAgentChats, useApp, useControl } from "../../context"
import { ToolHeader } from "../ToolRail"
import { AgentComposer } from "./AgentComposer"
import { AgentStart, useHome } from "./AgentPicker"
import { Changes } from "./Changes"
import { type Command, Commands } from "./Commands"
import { COLUMN, type Doing, handOver, Log } from "./Log"
import { PermissionCard, QuestionCard } from "./Requests"
import { Sides } from "./Sides"
import { Reply } from "./Text"
import { ToolRow } from "./ToolRow"

function doingNow({ running, requests, items, retrying, phase }: Agent, away: boolean): Doing {
  if (phase === "starting") return { word: "Starting", turns: true }
  if (!running) return null
  if (requests.length > 0) return away ? { word: "Waiting for you", turns: false } : null
  if (retrying) return { word: `Trying the model again: ${retrying}`, turns: true }
  if (items.at(-1)?.type === "reply") return { word: "Writing", turns: false }
  return { word: "Working", turns: true }
}

export function AgentTool({ agent }: { agent: AgentSession }) {
  const chats = useAgentChats()
  const control = useControl()
  const home = useHome(agent)
  const state = useStore(agent.store)
  const machine = agent.server ?? "this computer"
  const { items, requests, running, problem, phase, title } = state
  const empty = items.length === 0 && requests.length === 0 && !running
  const [atOpening] = useState(true)
  const server = useStore(chats.store, (state) => state.server)
  const unsaved = useApp(
    useShallow((app) => {
      const on = chats.filesOn(server)
      return Object.values(app.panes)
        .flatMap((pane) => pane.files?.open ?? [])
        .filter((file) => file.unsaved && isOn(file, on) && inside(file.path, agent.folder))
        .map((file) => fileName(file.path))
    }),
  )
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return
    event.preventDefault()
    if (agent.store.getState().running) agent.stop()
    else control.showTerminal()
  }
  const lastAsked = items.findLast((item) => item.type === "user")?.id
  const folder = atHome(agent.folder, home)
  const commands: Command[] = items
    .filter((item) => item.type === "tool")
    .filter((tool) => tool.kind === "execute" && tool.ended !== "refused" && !requests.some((request) => request.type === "permission" && request.tool.call === tool.call))
    .map((tool) => ({
      id: tool.id,
      command: toolWords(tool, agent.folder, home).what,
      where: folder,
      running: running && tool.id > (lastAsked ?? 0) && (tool.status === "pending" || tool.status === "in_progress"),
      code: tool.exit,
      output: tool.output,
    }))
  const render = (item: Item) => {
    switch (item.type) {
      case "user":
        return <p dir="auto" className="ml-auto w-fit max-w-[88%] rounded-lg bg-muted px-3 py-2 text-ui wrap-anywhere whitespace-pre-wrap">{item.text}</p>
      case "reply":
        return <Reply text={item.text} />
      case "tool":
        return (
          <ToolRow
            tool={item}
            folder={agent.folder}
            home={home}
            waiting={requests.some((request) => (request.type === "permission" ? request.tool.call === item.call : item.title === "question" && item.status !== "completed"))}
            over={!running || item.id < (lastAsked ?? 0)}
          />
        )
      case "changes":
        return <Changes agent={agent} turn={item} />
      case "plan":
        return (
          <ul className="flex flex-col gap-1 text-caption text-muted-foreground">
            {item.entries.map((entry, at) => (
              <li key={at}>
                {entry.status === "completed" ? "✓" : entry.status === "in_progress" ? "→" : "·"} {entry.content}
              </li>
            ))}
          </ul>
        )
      case "note":
        return <p className="text-caption text-muted-foreground">{item.text}</p>
      case "stopped":
        return (
          <p className="flex items-center gap-2 text-caption text-muted-foreground">
            <Square className="size-3.5 fill-current" />
            Stopped
          </p>
        )
      case "error":
        return <Trouble agent={agent} problem={{ text: item.text, detail: null, fix: null }} />
    }
  }
  return (
    <div className="contents" onKeyDown={onKeyDown}>
      <ToolHeader title={agent.agent.name} detail={title || "New conversation"}>
        <Button variant="ghost" size="icon" aria-label="New conversation" title="New conversation" disabled={items.length === 0 || running} onClick={(event) => (handOver(event), chats.openHere())}>
          <Plus />
        </Button>
      </ToolHeader>
      <Sides commands={<Commands commands={commands} />} count={commands.length}>
        {!empty && (
          <p title={`${agent.folder} on ${machine}`} className="flex shrink-0 items-center gap-2 border-b px-4 py-1.5 text-caption text-muted-foreground">
            <Folder className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">{folder.length > 32 ? `…/${folder.split("/").at(-1)}` : folder}</span>
            <span className="shrink-0">· {machine}</span>
            {state.noUndo !== null && <span className="min-w-0 truncate" title={`Undo isn’t available: ${state.noUndo}.`}>· no Undo</span>}
          </p>
        )}
        {empty ? (
          <AgentStart agent={agent} />
        ) : (
          <Log
            owner={agent}
            items={items}
            asked={lastAsked}
            waits={requests.length > 0}
            doing={(away) => doingNow(state, away)}
            render={render}
          >
            {requests.map((request, at) =>
              request.type === "permission" ? (
                <PermissionCard key={request.id} agent={agent} request={request} first={at === 0} />
              ) : (
                <QuestionCard key={request.id} agent={agent} request={request} />
              ),
            )}
          </Log>
        )}
        {state.left.length > 0 && (
          <div className="shrink-0 px-2 pb-2">
            <div className={COLUMN}>
              <div role="alert" className="flex flex-col items-start gap-2 rounded-lg border p-3 text-ui">
                <p className="wrap-anywhere">
                  {state.left.length === 1 ? "1 process from this turn is" : `${state.left.length} processes from this turn are`} still running on {machine}: {visible(state.left.map((process) => process.command).join(", "))}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="row" onClick={(event) => (handOver(event), void agent.endLeft())}>
                    {state.left.length === 1 ? "End it" : "End them"}
                  </Button>
                  <Button variant="ghost" size="row" onClick={(event) => (handOver(event), agent.leave())}>
                    {state.left.length === 1 ? "Leave it" : "Leave them"}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
        {problem && (
          <div className="shrink-0 px-2 pb-2">
            <div className={COLUMN}>
              <Trouble agent={agent} problem={problem} />
            </div>
          </div>
        )}
        {empty && phase === "starting" && (
          <p role="status" className="flex shrink-0 items-center justify-center gap-2 px-4 pb-2 text-caption text-muted-foreground">
            <LoaderCircle className="size-3.5 animate-spin" />
            Starting {agent.agent.name}
          </p>
        )}
        {!running && unsaved.length > 0 && (
          <p role="status" className="shrink-0 px-4 pb-2 text-caption wrap-anywhere">
            {unsaved.length === 1 ? `${visible(unsaved[0])} isn’t saved.` : `${unsaved.length} files of this folder aren’t saved.`} {agent.agent.name} only reads what is on disk.
          </p>
        )}
        <AgentComposer agent={agent} takesKeys={atOpening} />
      </Sides>
    </div>
  )
}

function Trouble({ agent, problem }: { agent: AgentSession; problem: Problem }) {
  const control = useControl()
  const chats = useAgentChats()
  const server = useStore(chats.store, (state) => state.server)
  const program = useStore(agent.store, (state) => state.program)
  const logIn = () => {
    if (!program) return
    const where = server ? { machine: { id: server.machine, name: server.name } } : { cwd: agent.folder }
    const opened = control.openTab({ command: [program, ...agent.agent.login], title: `${agent.agent.name} login`, ...where })
    control.report(opened)
    if (opened.ok) control.showTerminal()
  }
  return (
    <div role="alert" className="flex flex-col items-start gap-2 rounded-lg border p-3 text-ui">
      <p className="flex items-start gap-2">
        <span className="mt-1.5 size-2 shrink-0 rounded-full bg-peach" />
        <span className="min-w-0 wrap-anywhere">{problem.text}</span>
      </p>
      {problem.detail && <p className="max-h-24 self-stretch overflow-auto text-caption wrap-anywhere whitespace-pre-wrap text-muted-foreground">{problem.detail}</p>}
      {problem.fix && (
        <div className="flex flex-wrap gap-2">
          {problem.fix === "install" && (
            <Button variant="outline" size="row" onClick={() => void control.openLink(agent.agent.install).then((result) => control.report(result))}>
              How to install
            </Button>
          )}
          {problem.fix === "login" && program && (
            <Button variant="outline" size="row" onClick={logIn}>
              Log in in a new tab
            </Button>
          )}
          {problem.fix === "reconnect" ? (
            <Button variant="outline" size="row" onClick={(event) => (handOver(event), chats.reconnect())}>
              Reconnect and resume
            </Button>
          ) : (
            <Button variant="outline" size="row" onClick={(event) => (handOver(event), void agent.open())}>
              Try again
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
