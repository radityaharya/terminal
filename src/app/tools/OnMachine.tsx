import { type ReactNode, useMemo } from "react"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { type Machine, placeOf } from "@/control/store"
import { useApp, useControl } from "../context"
import { EmptyState } from "../EmptyState"
import { ToolHeader } from "./ToolRail"

export const heading = ({ id, name }: Machine) => (id === null ? "This computer" : name)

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
