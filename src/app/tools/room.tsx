import { type ComponentProps, createContext, useContext, useLayoutEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"

/** How much a tool can show. It goes by the tool's own size and not the window's. `low` leaves a list too little height below anything tall. */
export type Room = { width: "compact" | "medium" | "wide"; low: boolean }

/** In pixels, with the tool's header. */
export const MEDIUM = 560
export const WIDE = 800
export const HIGH = 608
/** A larger layout stays until it lacks this much, so that an edge held at a limit doesn't switch back and forth. */
export const SLACK = 16

export function roomOf(width: number, height: number, was: Room | null): Room {
  const fits = (size: number, limit: number, had: boolean | null) => size >= limit - (had ? SLACK : 0)
  const wide = fits(width, WIDE, was && was.width === "wide")
  const medium = fits(width, MEDIUM, was && was.width !== "compact")
  const next: Room = { width: wide ? "wide" : medium ? "medium" : "compact", low: !fits(height, HIGH, was && !was.low) }
  return was && was.width === next.width && was.low === next.low ? was : next
}

const Context = createContext<Room>({ width: "compact", low: false })

/** The room of the tool this is in. It changes only at a limit. What another width shows is moved or uncovered and never built anew, so that focus, typing, selection and scroll place stay. */
export const useRoom = () => useContext(Context)

/** The sheet of a tool. What is in it is there once its size is known, which is before anything is drawn. */
export function RoomSheet({ children, ...props }: ComponentProps<"aside">) {
  const sheet = useRef<HTMLElement>(null)
  const [room, setRoom] = useState<Room | null>(null)
  useLayoutEffect(() => {
    const at = sheet.current
    if (!at) return
    let now = roomOf(at.clientWidth, at.clientHeight, null)
    setRoom(now)
    const observer = new ResizeObserver(() => {
      const next = roomOf(at.clientWidth, at.clientHeight, now)
      if (next === now) return
      now = next
      // In the same frame, so that no layout is seen in a width it isn't for.
      flushSync(() => setRoom(next))
    })
    observer.observe(at)
    return () => observer.disconnect()
  }, [])
  return (
    <aside ref={sheet} data-width={room?.width} data-low={room?.low} {...props}>
      {room && <Context value={room}>{children}</Context>}
    </aside>
  )
}
