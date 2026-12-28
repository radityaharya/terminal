import { LoaderCircle, Pin } from "lucide-react"
import { type ReactNode, useMemo } from "react"
import { useShallow } from "zustand/react/shallow"
import { Button } from "@/components/ui/button"
import { HERE, type Machine, toolPlace } from "@/control/store"
import { useApp, useControl } from "../context"
import { EmptyState } from "../EmptyState"
import { ToolHeader } from "./ToolRail"

/** Says why what is above is out of date. At the bottom, so that nothing above it moves when it comes or goes. */
const Strip = ({ text, trying = false, children }: { text: string; trying?: boolean; children: ReactNode }) => (
  <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-2 border-t py-2 pr-2 pl-4 text-caption">
    <span className="grid size-3.5 shrink-0 place-items-center">
      {trying ? <LoaderCircle className="size-3.5 animate-spin" /> : <span className="size-2 rounded-full bg-peach" />}
    </span>
    <span className="min-w-0 flex-1 basis-32 wrap-anywhere">{text}</span>
    <span className="ml-auto flex">{children}</span>
  </div>
)

export const Trouble = ({ text, trying, onRetry }: { text: string; trying: boolean; onRetry(): void }) => (
  <Strip text={text} trying={trying}>
    <Button variant="ghost" size="row" onClick={onRetry}>
      Try now
    </Button>
  </Strip>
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

/** The server isn't connected. It is said `below` what was read before, or in place of it when there is nothing. */
export function Lost({ text, below }: { text: string; below: boolean }) {
  const control = useControl()
  const pinned = useApp(({ pin }) => pin !== null)
  const step = useApp((app) => toolPlace(app).step)
  const size = below ? "row" : "default"
  const buttons = (
    <>
      {step && (
        <Button variant={below ? "ghost" : "default"} size={size} onClick={() => control.report(control.connectTools())}>
          {STEPS[step]}
        </Button>
      )}
      {pinned && (
        <Button variant={below ? "ghost" : "outline"} size={size} onClick={() => control.report(control.togglePin())}>
          Unpin
        </Button>
      )}
    </>
  )
  if (below) return <Strip text={text}>{buttons}</Strip>
  return (
    <div role="alert" className="m-auto">
      <EmptyState title={text}>{buttons}</EmptyState>
    </div>
  )
}

/** `lost` says why the machine can't be used now. Its `id` may be missing then, as this computer's is, so nothing may be asked of it. */
export type Site = { machine: Machine; server: string; lost: string | null }

/** Where a tool is: the machine it is pinned to, or else that of the pane in use. No other takes its place when it can't be reached. */
export function useSite(): Site {
  const { id, name, key, problem } = useApp(
    useShallow((app) => {
      const { machine, key, problem } = toolPlace(app)
      return { ...machine, key, problem }
    }),
  )
  const machine = useMemo(() => ({ id, name }), [id, name])
  return { machine, server: key, lost: problem }
}
