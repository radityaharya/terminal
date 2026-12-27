import { Activity, Container, Maximize2, MessageCircleQuestionMark, Minimize2, Sparkles, X } from "lucide-react"
import type { ComponentType, ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { type ActionId, ACTIONS } from "@/control/actions"
import { paneToAskAbout, type ToolId } from "@/control/store"
import { cn } from "@/lib/utils"
import { useApp, useControl, useKeys } from "../context"
import { KeyHint } from "../KeyHints"
import { loadable } from "../loadable"
import { keepFocus } from "../tabs"

const AiTool = loadable("The AI sidebar", () => import("./AiTool"))
const DockerTool = loadable("Docker", () => import("./DockerTool"))
const MonitorTool = loadable("The monitor", () => import("./MonitorTool"))

type ToolEntry = { name: string; action: ActionId; icon: ReactNode; View: ComponentType }

const TOOLS: Record<ToolId, ToolEntry> = {
  ai: { name: "AI", action: "toggleAi", icon: <Sparkles />, View: AiTool.View },
  docker: { name: "Docker", action: "toggleDocker", icon: <Container />, View: DockerTool.View },
  monitor: { name: "Monitor", action: "toggleMonitor", icon: <Activity />, View: MonitorTool.View },
}

export const preloadTools = () => Promise.all([AiTool.preload(), DockerTool.preload(), MonitorTool.preload()])

/** The tools at the window's edge. One opens at a time, beside the terminal. */
export function ToolRail() {
  return (
    <nav aria-label="Tools" onMouseDown={keepFocus} className="flex w-8 shrink-0 flex-col gap-1">
      {(Object.keys(TOOLS) as ToolId[]).map((id) => (
        <RailButton key={id} id={id} />
      ))}
      <AskWhy />
    </nav>
  )
}

/** Here and not in the pane, where it would cover text. It leaves with the next key press or command. */
function AskWhy() {
  const control = useControl()
  const pane = useApp(paneToAskAbout)
  const code = useApp((state) => (pane ? state.panes[pane].lastCode : null))
  const keys = useKeys("askWhy")
  if (!pane) return null
  const name = `Ask why the last command failed with code ${code}`
  return (
    <Button
      variant="outline"
      size="icon"
      data-ask-why
      aria-label={name}
      title={keys ? `${name} (${keys})` : name}
      onClick={() => control.askWhy(pane)}
      className="relative"
    >
      <MessageCircleQuestionMark />
      <KeyHint action="askWhy" />
    </Button>
  )
}

function RailButton({ id }: { id: ToolId }) {
  const control = useControl()
  const { name, action, icon } = TOOLS[id]
  const open = useApp((state) => state.tool === id)
  const keys = useKeys(action)
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={name}
      aria-pressed={open}
      title={keys ? `${name} (${keys})` : name}
      onClick={() => control.toggleTool(id)}
      className="relative"
    >
      {icon}
      <KeyHint action={action} />
    </Button>
  )
}

/** The open tool, in a sheet like the terminal's. */
export function ToolSheet() {
  const tool = useApp((state) => state.tool)
  const expanded = useApp((state) => state.toolExpanded)
  if (!tool) return null
  const { name, View } = TOOLS[tool]
  return (
    <aside
      data-tool={tool}
      aria-label={name}
      className={cn("flex shrink-0 flex-col overflow-hidden rounded-xl border bg-background", expanded ? "w-3/5" : "w-tool")}
    >
      <View />
    </aside>
  )
}

/** The bar on top of every tool: its name, what it is looking at, and its size. */
export function ToolHeader({ title, detail, children }: { title: string; detail: string; children?: ReactNode }) {
  const control = useControl()
  const expanded = useApp((state) => state.toolExpanded)
  const { label } = ACTIONS.toggleToolSize
  return (
    <header className="flex h-bar shrink-0 items-center gap-1 border-b pr-2 pl-4">
      <h2 className="text-label">{title}</h2>
      <span title={detail} className="min-w-0 flex-1 truncate px-1 text-caption text-muted-foreground">
        {detail}
      </span>
      {children}
      <Button variant="ghost" size="icon" aria-label={label} title={expanded ? "Shrink" : "Expand"} onClick={() => control.toggleToolSize()}>
        {expanded ? <Minimize2 /> : <Maximize2 />}
      </Button>
      <Button variant="ghost" size="icon" aria-label={`Close ${title}`} title="Close" onClick={() => control.closeTool()}>
        <X />
      </Button>
    </header>
  )
}
