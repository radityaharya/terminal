import { Ellipsis, Minus, Plus } from "lucide-react"
import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { MenuItem } from "../PointMenu"
import { busyKey, type Machine } from "@/control/store"
import type { NodeChange, ServiceChange, SwarmNode, SwarmService } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { useApp, useControl } from "../context"
import { useRoom } from "./room"
import { type Manager, nodeQuestion, questionFor, stackLeftNote, stackQuestion } from "./swarm"

const MOST = 9999
const REST = 300

/** Makes a change to a service, after asking where something stops. Whether it was made. */
export function useChange(machine: Machine, changed: () => Promise<unknown>) {
  const control = useControl()
  return async (service: SwarmService, change: ServiceChange) => {
    const result = await control.dockerService(machine, service.id, change, questionFor(change, service, machine.name))
    if (!result.ok && result.error.code === "refused") return false
    control.report(result)
    await changed()
    return result.ok
  }
}

export function useNodeChange(machine: Machine, changed: () => Promise<unknown>) {
  const control = useControl()
  return async (swarm: Manager, node: SwarmNode, change: NodeChange) => {
    const result = await control.dockerNode(machine, node.id, change, nodeQuestion(change, node, swarm, machine.name))
    if (!result.ok && result.error.code === "refused") return false
    control.report(result)
    await changed()
    return result.ok
  }
}

export function nodeItems(node: SwarmNode, change: (change: NodeChange) => void, off: boolean): MenuItem[] {
  // Why it can't be removed stands in its name.
  const stays = node.manager ? "a manager" : node.state !== "down" ? "not down" : null
  return [
    ...(node.availability === "active" ? [] : [{ label: "Activate node", disabled: off, run: () => change("activate") }]),
    ...(node.availability === "drain" ? [] : [{ label: "Drain node", disabled: off, run: () => change("drain") }]),
    "divider",
    { label: stays ? `Remove node (${stays})` : "Remove node", disabled: off || stays !== null, destructive: true, run: () => change("remove") },
  ]
}

export function useStackRemoval(machine: Machine, changed: () => Promise<unknown>) {
  const control = useControl()
  return async (stack: string) => {
    const parts = await control.dockerStack(machine, stack)
    if (!parts.ok) {
      control.report(parts)
      return false
    }
    const result = await control.dockerRemoveStack(machine, stack, parts.value, stackQuestion(stack, parts.value, machine.name))
    if (!result.ok && result.error.code === "refused") return false
    control.report(result)
    if (result.ok && result.value.length > 0) control.notify(stackLeftNote(stack, parts.value, result.value), "error")
    await changed()
    return result.ok
  }
}

export const stackItems = (remove: () => void, off: boolean): MenuItem[] => [{ label: "Remove stack", disabled: off, destructive: true, run: remove }]

export function StackButtons({ machine, stack, off, remove, onMore }: { machine: Machine; stack: string; off: boolean; remove(): void; onMore(event: MouseEvent, items: MenuItem[]): void }) {
  const busy = useApp((state) => state.dockerBusy.includes(busyKey(machine.id, `stack ${stack}`)))
  return (
    <Button variant="ghost" size="icon" aria-label={`More for ${stack}`} title="More" aria-haspopup="menu" disabled={off || busy} focusableWhenDisabled onClick={(event) => onMore(event, stackItems(remove, off))}>
      <Ellipsis />
    </Button>
  )
}

/** What can be done to a service besides scaling it. */
export function serviceItems(service: SwarmService, change: (change: ServiceChange) => void, off: boolean): MenuItem[] {
  return [
    { label: "Force update", disabled: off || service.mode === "job", run: () => change({ type: "update" }) },
    { label: "Roll back", disabled: off || !service.previous, run: () => change({ type: "rollback" }) },
    "divider",
    { label: "Remove service", disabled: off, destructive: true, run: () => change({ type: "remove" }) },
  ]
}

type Change = (service: SwarmService, change: ServiceChange) => Promise<boolean>

/** Minus, the number and plus. A press acts at once, and those made while one is on its way are sent as one. */
function Scale({ service, off, change, focus }: { service: SwarmService; off: boolean; change: Change; focus: boolean }) {
  /** The number asked for, until it is seen to be so. */
  const [asked, setAsked] = useState<number | null>(null)
  const [typed, setTyped] = useState<string | null>(null)
  const next = useRef<number | null>(null)
  const sending = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focus) input.current?.select()
  }, [focus])
  const shown = asked ?? service.wanted
  const send = async (replicas: number) => {
    next.current = replicas
    setAsked(replicas)
    if (sending.current) return
    sending.current = true
    let now = service
    while (next.current !== null && next.current !== now.wanted) {
      const wanted: number = next.current
      if (!(await change(now, { type: "scale", replicas: wanted }))) break
      now = { ...now, wanted }
      if (next.current === wanted) break
    }
    sending.current = false
    next.current = null
    setAsked(null)
  }
  const set = (replicas: number) => void send(Math.min(MOST, Math.max(0, replicas)))
  const commit = () => {
    if (typed !== null && /^\d+$/.test(typed.trim())) set(Number(typed))
    setTyped(null)
  }
  return (
    <div role="group" aria-label={`Replicas of ${service.name}`} className="flex shrink-0 items-center">
      <Button variant="ghost" size="icon" aria-label="One replica fewer" title="One replica fewer" disabled={off || shown === 0} focusableWhenDisabled onClick={() => set(shown - 1)}>
        <Minus />
      </Button>
      <input
        ref={input}
        aria-label="Replicas"
        inputMode="numeric"
        disabled={off}
        value={typed ?? String(shown)}
        onChange={(event) => setTyped(event.target.value.slice(0, 4))}
        onBlur={() => setTyped(null)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            // A question may open now, and this press isn't an answer to it.
            event.preventDefault()
            commit()
          }
          if (event.key === "Escape" && typed !== null) {
            event.preventDefault()
            setTyped(null)
          }
        }}
        className="h-8 w-10 rounded-sm bg-transparent text-center font-mono text-meta outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      />
      <Button variant="ghost" size="icon" aria-label="One replica more" title="One replica more" disabled={off || shown >= MOST} focusableWhenDisabled onClick={() => set(shown + 1)}>
        <Plus />
      </Button>
    </div>
  )
}

/** The buttons beside an opened service's name. */
export function ServiceButtons({ machine, service, off, change, focus, onMore }: { machine: Machine; service: SwarmService; off: boolean; change: Change; focus: boolean; onMore(event: MouseEvent, items: MenuItem[]): void }) {
  const busy = useApp((state) => state.dockerBusy.includes(busyKey(machine.id, service.id)))
  return (
    <>
      {service.mode === "replicated" && <Scale service={service} off={off} change={change} focus={focus} />}
      <Button
        variant="ghost"
        size="icon"
        aria-label={`More for ${service.name}`}
        title="More"
        aria-haspopup="menu"
        disabled={off || busy}
        focusableWhenDisabled
        onClick={(event) => onMore(event, serviceItems(service, (what) => void change(service, what), off))}
      >
        <Ellipsis />
      </Button>
    </>
  )
}

export function NodeButtons({ machine, node, off, change, onMore }: { machine: Machine; node: SwarmNode; off: boolean; change(change: NodeChange): void; onMore(event: MouseEvent, items: MenuItem[]): void }) {
  const busy = useApp((state) => state.dockerBusy.includes(busyKey(machine.id, node.id)))
  return (
    <Button variant="ghost" size="icon" aria-label={`More for ${node.name}`} title="More" aria-haspopup="menu" disabled={off || busy} focusableWhenDisabled onClick={(event) => onMore(event, nodeItems(node, change, off))}>
      <Ellipsis />
    </Button>
  )
}

/** A service's tasks and its log: one above the other with room for both, and else by turns. */
export function ServiceViews({ tasks, log, toLog, wait }: { tasks: ReactNode; log: ReactNode; /** Each time this grows, the log comes into view. */ toLog: number; /** The log starts after a moment, as the arrows may move on. */ wait: boolean }) {
  const { width, low } = useRoom()
  const both = width !== "compact" && !low
  const [view, setView] = useState<"tasks" | "log">("tasks")
  /** A log is read once it has been in sight, and from then on stays. */
  const seen = useRef(false)
  const [rested, setRested] = useState(!wait)
  useEffect(() => {
    const timer = setTimeout(() => setRested(true), REST)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    if (toLog) setView("log")
  }, [toLog])
  seen.current ||= rested && (both || view === "log")
  // The one out of sight keeps its size, so that its scroll place stays.
  const part = (name: typeof view, children: ReactNode) => (
    <div
      data-part={name}
      inert={!both && view !== name}
      // With less room, what was last used is what stays in view.
      onFocus={() => setView(name)}
      onPointerDown={() => setView(name)}
      className={cn("flex min-h-0 flex-col", both ? (name === "tasks" ? "flex-[2] border-b" : "flex-[3]") : cn("absolute inset-0", view !== name && "invisible"))}
    >
      {children}
    </div>
  )
  return (
    <>
      {!both && (
        <nav aria-label="Service views" className="flex shrink-0 gap-1 border-b px-2 py-1">
          {(["tasks", "log"] as const).map((name) => (
            <Button key={name} variant="ghost" size="row" aria-pressed={view === name} onClick={() => setView(name)} className="px-2">
              {name === "tasks" ? "Tasks" : "Log"}
            </Button>
          ))}
        </nav>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {part("tasks", tasks)}
        {part("log", seen.current && log)}
      </div>
    </>
  )
}
