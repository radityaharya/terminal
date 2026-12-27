import { type KeyboardEvent, type PointerEvent, useRef } from "react"
import { limitWidth, type Part, WIDTHS, widthOf } from "@/control/widths"
import { cn } from "@/lib/utils"
import { useApp, useControl } from "./context"

const STEP = 8
/** A click that trembles isn't a drag. */
const SLACK = 3

/** What is there when an edge is taken: its width, the most that fits, and what to choose for a wanted width. */
export type Taken = { shown: number; room?: number; share?: number; choose?(wanted: number): number }

export const useWidth = (part: Part) => useApp((state) => widthOf(state, part))

type ResizerProps = { part: Part; label: string; grows: "right" | "left"; take(handle: HTMLElement): Taken; className: string; line: string; tabIndex?: number }

/** An edge that is dragged like the one between split panes. The arrow keys move it too, and a double click restores the usual width. */
export function Resizer({ part, label, grows, take, className, line, tabIndex = 0 }: ResizerProps) {
  const control = useControl()
  const width = useWidth(part)
  const drag = useRef<(Taken & { from: number; moving: boolean }) | null>(null)
  const { min, max, usual } = WIDTHS[part]

  const save = (value: number) => void control.changeSettings({ [part]: value }).then((result) => control.report(result))
  const wider = ({ shown, room, share = 1, choose = (wanted) => wanted }: Taken, by: number) =>
    limitWidth(part, choose(shown + (grows === "right" ? by : -by) / share), room)

  const onPointerMove = ({ clientX }: PointerEvent) => {
    const { current } = drag
    if (!current) return
    current.moving ||= Math.abs(clientX - current.from) >= SLACK
    if (current.moving) control.resize({ part, width: wider(current, clientX - current.from) })
  }
  const stop = (keep: boolean) => {
    const { current } = drag
    drag.current = null
    if (!current?.moving) return
    const chosen = widthOf(control.store.getState(), part)
    // At the end of the room, a wider width that was chosen in a larger window stays.
    if (keep && chosen !== Math.round(current.shown)) save(chosen)
    control.resize(null)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
    event.preventDefault()
    const taken = take(event.currentTarget)
    const next = wider({ ...taken, share: 1 }, event.key === "ArrowRight" ? STEP : -STEP)
    if (next !== Math.round(taken.shown)) save(next)
  }
  return (
    <div
      role="separator"
      tabIndex={tabIndex}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        // Tabs would take it for the start of a new order.
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { ...take(event.currentTarget), from: event.clientX, moving: false }
      }}
      onPointerMove={onPointerMove}
      onPointerUp={() => stop(true)}
      onPointerCancel={() => stop(false)}
      onDoubleClick={() => save(usual)}
      onKeyDown={onKeyDown}
      className={cn("group/edge absolute z-10 w-2 cursor-col-resize touch-none outline-none", className)}
    >
      <div className={cn("absolute w-px transition-colors group-hover/edge:bg-input group-focus-visible/edge:w-0.5 group-focus-visible/edge:bg-ring group-active/edge:bg-input", line)} />
    </div>
  )
}

/** The sidebar and the tool grow at the cost of the terminal's sheet. */
export function roomFor(shown: number, terminal: number): number {
  const sheet = document.querySelector("main")?.firstElementChild?.getBoundingClientRect().width ?? 0
  return shown + sheet - terminal
}
