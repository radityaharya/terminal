import { LoaderCircle, Pin } from "lucide-react"
import { type ReactNode, useMemo } from "react"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { HERE, type Machine, toolPlace } from "@/control/store"
import { useApp, useControl } from "../context"
import { EmptyState } from "../EmptyState"
import { ToolHeader } from "./ToolRail"

/** Says why what is above is out of date. At the bottom, so that nothing above it moves when it comes or goes. */
export const Trouble = ({ text, trying, onRetry }: { text: string; trying: boolean; onRetry(): void }) => (
  <div role="status" className="flex shrink-0 items-center gap-2 border-t py-2 pr-2 pl-4 text-caption">
    <span className="grid size-3.5 shrink-0 place-items-center">
      {trying ? <LoaderCircle className="size-3.5 animate-spin" /> : <span className="size-2 rounded-full bg-peach" />}
    </span>
    <span className="min-w-0 flex-1 wrap-anywhere">{text}</span>
    <Button variant="ghost" size="row" onClick={onRetry}>
      Try now
    </Button>
  </div>
)

/** The bar of a tool that is on a machine. Its pin keeps Docker and the monitor there. */
export function MachineHeader({ title, name, status, full = status, usable = true }: { title: string; name: string; status: string; /** The same with more to it, for the tooltip. */ full?: string; usable?: boolean }) {
  const control = useControl()
  const pinned = useApp(({ pin }) => pin !== null)
  const shown = name === HERE.name ? "This computer" : name
  const pin = (
    <Button
      variant="ghost"
      size="icon"
      disabled={!pinned && !usable}
      focusableWhenDisabled
      aria-label={`Keep Docker and the monitor on ${name}`}
      aria-pressed={pinned}
      title={pinned ? "Unpin, to follow the pane in use" : `Pin to ${name}`}
      onClick={() => control.report(control.togglePin())}
      className="aria-pressed:[&_svg]:fill-current"
    >
      <Pin />
    </Button>
  )
  return <ToolHeader title={title} lead={pin} name={shown} detail={status} hint={`${pinned ? `Pinned to ${name}` : shown} · ${full}`} />
}

const STEPS = { show: "Show its terminal", reconnect: "Reconnect", open: "Connect" }

/** A tool on the machine it is pinned to, or else on that of the pane in use. One that can't be reached is said, and no other takes its place. */
export function OnMachine({ title, children }: { title: string; children(machine: Machine): ReactNode }) {
  const control = useControl()
  const pinned = useApp(({ pin }) => pin !== null)
  const { id, name, problem, step } = useApp(
    useShallow((app) => {
      const { machine, problem, step } = toolPlace(app)
      return { ...machine, problem, step }
    }),
  )
  const machine = useMemo(() => ({ id, name }), [id, name])
  if (problem === null) return children(machine)
  return (
    <div className="contents" onKeyDown={({ key }) => key === "Escape" && control.showTerminal()}>
      <MachineHeader title={title} name={name} status="Not connected" usable={false} />
      <div role="alert" className="m-auto">
        <EmptyState title={problem}>
          {step && <Button onClick={() => control.report(control.connectTools())}>{STEPS[step]}</Button>}
          {pinned && (
            <Button variant="outline" onClick={() => control.report(control.togglePin())}>
              Unpin
            </Button>
          )}
        </EmptyState>
      </div>
    </div>
  )
}
