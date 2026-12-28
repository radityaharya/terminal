import { Activity, Container, Maximize2, Minimize2, Sparkles, PanelsRightBottom, X } from "lucide-react"
import { type ComponentType, type MouseEvent, type ReactNode, useEffect, useState } from "react"
import { useStore } from "zustand"
import { Button } from "@/components/ui/button"
import { type ActionId, ACTIONS } from "@/control/actions"
import { paneToAskAbout, type ToolId } from "@/control/store"
import { TERMINAL, WIDTHS } from "@/control/widths"
import { useAgentChats, useApp, useAssistant, useControl, useKeys } from "../context"
import { KeyHint } from "../KeyHints"
import { loadable } from "../loadable"
import { Resizer, roomFor, useWidth } from "../Resizer"
import { keepFocus } from "../tabs"
import { RoomSheet } from "./room"

const AiTool = loadable("The AI sidebar", () => import("./AiTool"))
const DockerTool = loadable("Docker", () => import("./DockerTool"))
const MonitorTool = loadable("The monitor", () => import("./MonitorTool"))
const ZellijTool = loadable("Zellij", () => import("./ZellijTool"))

type ToolEntry = { name: string; action: ActionId; icon: ReactNode; View: ComponentType }

const TOOLS: Record<ToolId, ToolEntry> = {
  ai: { name: "AI", action: "toggleAi", icon: <Sparkles />, View: AiTool.View },
  docker: { name: "Docker", action: "toggleDocker", icon: <Container />, View: DockerTool.View },
  monitor: { name: "Monitor", action: "toggleMonitor", icon: <Activity />, View: MonitorTool.View },
  zellij: { name: "Zellij", action: "toggleZellij", icon: <PanelsRightBottom />, View: ZellijTool.View },
}

export const preloadTools = () => Promise.all([AiTool.preload(), DockerTool.preload(), MonitorTool.preload()])

/** Looking for Zellij waits until the window is up and the first terminal has started. */
const LOOK_AFTER = 1500

/** The tools at the window's edge. One opens at a time, beside the terminal. */
export function ToolRail() {
  const control = useControl()
  const zellij = useApp((state) => state.zellijFound)
  useEffect(() => {
    let stop = () => {}
    const timer = setTimeout(() => {
      stop = control.zellij.follow()
    }, LOOK_AFTER)
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [control])
  useEffect(() => {
    if (zellij) void ZellijTool.preload().catch(() => {})
  }, [zellij])
  return (
    <nav aria-label="Tools" onMouseDown={keepFocus} className="flex w-8 shrink-0 flex-col gap-1">
      {/* The last one, so that the others never move when it appears. */}
      {(Object.keys(TOOLS) as ToolId[]).filter((id) => id !== "zellij" || zellij).map((id) => (
        <RailButton key={id} id={id} />
      ))}
      <AskWhy />
    </nav>
  )
}

/** The AI's icon over the code that the tab shows too. Here and not in the pane, where it would cover text. It leaves with the next key press or command. */
function AskWhy() {
  const control = useControl()
  const pane = useApp(paneToAskAbout)
  const code = useApp((state) => (pane ? state.panes[pane].lastCode : null))
  const keys = useKeys("askWhy")
  if (!pane) return null
  const name = `Ask the AI why the last command failed with code ${code}`
  return (
    <Button
      variant="outline"
      size="icon"
      data-ask-why
      aria-label={name}
      title={keys ? `${name} (${keys})` : name}
      onClick={() => control.askWhy(pane)}
      className="relative h-auto flex-col gap-0.5 py-1.5"
    >
      <Sparkles />
      <span className="font-mono text-key text-destructive-text">{code}</span>
      <KeyHint action="askWhy" />
    </Button>
  )
}

function RailButton({ id }: { id: ToolId }) {
  const control = useControl()
  const { name, action, icon } = TOOLS[id]
  const open = useApp((state) => state.tool === id)
  const keys = useKeys(action)
  const asks = useStore(useAssistant().store, (state) => state.entries.some((entry) => entry.type === "step" && entry.state === "waiting"))
  const agent = useStore(useAgentChats().store, (state) => state.agent)
  const [agentAsks, setAgentAsks] = useState(false)
  useEffect(() => {
    const look = () => setAgentAsks((agent?.store.getState().requests.length ?? 0) > 0)
    look()
    return agent?.store.subscribe(look)
  }, [agent])
  // With the sidebar away, a request would wait with nothing to show for it.
  const waiting = id === "ai" && !open && (asks || agentAsks)
  const label = waiting ? `${name}, waiting for you` : name
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      aria-pressed={open}
      title={keys ? `${label} (${keys})` : label}
      onClick={() => control.toggleTool(id)}
      className="relative"
    >
      {icon}
      {waiting && <span className="absolute top-1 right-1 size-2 rounded-full bg-peach" />}
      <KeyHint action={action} />
    </Button>
  )
}

/** A click in a tool leaves the keyboard where it was, so typing goes on in the terminal. Fields still take it, and text can be selected. */
function keepFocusInTool(event: MouseEvent) {
  const target = event.target as HTMLElement
  if (target.closest("button") || !target.closest("input, textarea, label, a, .select-text, [tabindex]")) event.preventDefault()
}

/** The open tool, in a sheet like the terminal's. */
export function ToolSheet() {
  const tool = useApp((state) => state.tool)
  const expanded = useApp((state) => state.toolExpanded)
  if (!tool) return null
  const { name, View } = TOOLS[tool]
  return (
    <Sized expanded={expanded}>
      <RoomSheet data-tool={tool} aria-label={name} onMouseDown={keepFocusInTool} className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background">
        <View />
      </RoomSheet>
    </Sized>
  )
}

/** On its own, so a drag of its edge draws nothing inside it again. The rail and the gaps take 48px. */
function Sized({ expanded, children }: { expanded: boolean; children: ReactNode }) {
  const width = useWidth("toolWidth")
  return (
    <div style={{ width: expanded ? "60%" : `clamp(${WIDTHS.toolWidth.min}px, ${width}px, 100% - ${TERMINAL + 48}px)` }} className="relative flex shrink-0">
      {children}
      {!expanded && (
        <Resizer
          part="toolWidth"
          label="Resize the tool"
          grows="left"
          take={(handle) => {
            const shown = (handle.parentElement as HTMLElement).getBoundingClientRect().width
            return { shown, room: roomFor(shown, TERMINAL) }
          }}
          className="inset-y-0 -left-1.5"
          line="inset-y-4 left-1.5"
        />
      )}
    </div>
  )
}

type HeaderProps = { title: string; /** Cut last, when a `name` stands before it. */ detail: string; name?: string; hint?: string; /** Belongs to the name. */ lead?: ReactNode; children?: ReactNode }

/** The bar on top of every tool: its name, what it is looking at, and its size. */
export function ToolHeader({ title, detail, name, hint = detail, lead, children }: HeaderProps) {
  const control = useControl()
  const expanded = useApp((state) => state.toolExpanded)
  const { label } = ACTIONS.toggleToolSize
  return (
    <header className="flex h-bar shrink-0 items-center gap-1 border-b pr-2 pl-4">
      <h2 className="text-label">{title}</h2>
      {lead}
      <span title={hint} className="flex min-w-0 flex-1 px-1 text-caption text-muted-foreground">
        {name && <span className="truncate">{name}</span>}
        <span className={name ? "shrink-0 whitespace-pre" : "truncate"}>{name ? ` · ${detail}` : detail}</span>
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
