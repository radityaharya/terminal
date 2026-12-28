import { LoaderCircle } from "lucide-react"
import { type ReactNode, useMemo } from "react"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { type Machine, placeOf } from "@/control/store"
import { useApp, useControl } from "../context"
import { EmptyState } from "../EmptyState"
import { ToolHeader } from "./ToolRail"

export const heading = ({ id, name }: Machine) => (id === null ? "This computer" : name)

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

/** A tool on the machine of the pane in use. One that can't be reached is said, and no other takes its place. */
export function OnMachine({ title, children }: { title: string; children(machine: Machine): ReactNode }) {
  const control = useControl()
  const pane = useApp(({ tabs, activeTab }) => tabs.find(({ id }) => id === activeTab)?.activePane)
  const { id, name, problem, state } = useApp(
    useShallow((app) => {
      const { machine, problem, state } = placeOf(app, pane)
      return { ...machine, problem, state }
    }),
  )
  const machine = useMemo(() => ({ id, name }), [id, name])
  if (problem === null) return children(machine)
  return (
    <div className="contents" onKeyDown={({ key }) => key === "Escape" && control.showTerminal()}>
      {/* A server without a connection has no id either. */}
      <ToolHeader title={title} detail={`${name} · Not connected`} />
      <div role="alert" className="m-auto">
        <EmptyState title={problem}>{state === "ended" && pane && <Button onClick={() => void control.restartPane(pane)}>Reconnect</Button>}</EmptyState>
      </div>
    </div>
  )
}
