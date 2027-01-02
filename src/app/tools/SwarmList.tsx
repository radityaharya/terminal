import { useQuery } from "@tanstack/react-query"
import { useVirtualizer } from "@tanstack/react-virtual"
import { type KeyboardEvent, type MouseEvent, type RefObject, useEffect, useRef } from "react"
import type { DockerSwarm, SwarmVault } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { useControl } from "../context"
import { END } from "./DockerLogs"
import type { Site } from "./OnMachine"
import { later } from "./retry"
import type { Leads, SwarmRow } from "./swarm"

/** Docker says nothing when a task fails, so this is how often it is looked for. */
const ALL = 15_000
const ONE = 5000
/** On a slow line, a look waits this many times as long as the last one took. */
const REST = 4

/** Looks at once and whenever `changed` does, and then `every` so often. One at a time, and not while the window is away. */
function useLooks(look: () => Promise<unknown>, on: boolean, every: number | null, changed: unknown) {
  const running = useRef<Promise<unknown> | null>(null)
  /** What it last looked for, when, and how long that took. */
  const last = useRef<{ changed: unknown; at: number; took: number } | null>(null)
  useEffect(() => {
    if (!on) {
      last.current = null
      return
    }
    let over = false
    let callOff = () => {}
    const wait = () => {
      const { at = 0, took = 0 } = last.current ?? {}
      if (every !== null) callOff = later(turn, Math.max(0, at + took + Math.max(every, REST * took) - Date.now()))
    }
    const turn = async () => {
      // One that was on its way may have missed what changed.
      while (running.current) await running.current
      if (over) return
      const now = { changed, at: Date.now(), took: 0 }
      last.current = now
      running.current = look().finally(() => {
        running.current = null
        now.took = Date.now() - now.at
      })
      await running.current
      if (!over) wait()
    }
    // Only how often it looks may have changed.
    if (last.current && last.current.changed === changed) wait()
    else callOff = later(turn, 0)
    return () => {
      over = true
      callOff()
    }
  }, [on, every, changed, look])
}

/** The part a machine has in a swarm, and for a manager what is in it. `listed` keeps looking, for a list that is in view. */
export function useSwarm({ machine, server }: Site, on: boolean, listed: boolean, changed: number) {
  const control = useControl()
  const { data, error, dataUpdatedAt, refetch } = useQuery({
    queryKey: ["swarm", server],
    enabled: false,
    networkMode: "always",
    queryFn: async (): Promise<DockerSwarm> => {
      const swarm = await control.dockerSwarm(machine)
      if (!swarm.ok) throw new Error(swarm.error.message)
      return swarm.value
    },
  })
  useLooks(refetch, on, listed && (error || data?.type === "manager" || data?.type === "broken") ? ALL : null, changed)
  return { swarm: data, problem: error?.message ?? null, looked: dataUpdatedAt, refetch }
}

/** The secrets and configs, read only while their list is in view. */
export function useVault({ machine, server }: Site, on: boolean, changed: number) {
  const control = useControl()
  const { data, error, refetch } = useQuery({
    queryKey: ["vault", server],
    enabled: false,
    networkMode: "always",
    queryFn: async (): Promise<SwarmVault> => {
      const vault = await control.dockerVault(machine)
      if (!vault.ok) throw new Error(vault.error.message)
      return vault.value
    },
  })
  useLooks(refetch, on, null, changed)
  return { vault: data, problem: on ? (error?.message ?? null) : null, refetch }
}

/** The tasks of the opened service, looked at more often. */
export function useTasks({ machine, server }: Site, service: string | null, on: boolean) {
  const control = useControl()
  const { data, error, dataUpdatedAt, refetch } = useQuery({
    queryKey: ["tasks", server, service],
    enabled: false,
    networkMode: "always",
    queryFn: async () => {
      const tasks = await control.dockerTasks(machine, service ?? "")
      if (!tasks.ok) throw new Error(tasks.error.message)
      return tasks.value
    },
  })
  useLooks(refetch, on && service !== null, ONE, service)
  return { tasks: data, looked: dataUpdatedAt, problem: service === null ? null : (error?.message ?? null) }
}

export type Spot = { key: string | null; offset: number }

type Props = {
  label: string
  rows: SwarmRow[]
  /** What it shows can't be read anew. */
  stale: boolean
  /** Where it was left, to come back to. */
  from: RefObject<Spot | undefined>
  /** Whether the keyboard comes back to the row too. */
  focus: boolean
  onOpen(opened: Leads): void
  /** The row whose item is open beside the list. */
  current?: string | null
  /** With it, the arrows open what they land on. */
  onStep?(opened: Leads): void
  /** Whether there is room for a column more. */
  columns?: boolean
  onMenu(event: MouseEvent, name: string, id: string): void
}

export function SwarmList({ label, rows, stale, from, focus, onOpen, onMenu, current, onStep, columns }: Props) {
  const list = useRef<HTMLDivElement>(null)
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => list.current,
    estimateSize: () => 52,
    getItemKey: (index) => rows[index].key,
    paddingEnd: END,
    overscan: 6,
    initialOffset: () => from.current?.offset ?? 0,
  })
  const back = useRef(focus ? (from.current?.key ?? null) : null)
  useEffect(() => {
    if (!back.current) return
    // The row is there only once the list has been measured.
    const at = rows.some(({ key }) => key === back.current) ? `="${CSS.escape(back.current)}"` : ""
    const row = list.current?.querySelector<HTMLElement>(`button[data-row${at}]`)
    if (!row) return
    back.current = null
    row.focus({ preventScroll: true })
  })
  /** Up, Down, Home, End and the page keys go from row to row. */
  const step = (event: KeyboardEvent) => {
    // The web view makes no right click of the Menu key by itself.
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault()
      const row = event.target as HTMLElement
      const { left, bottom } = row.getBoundingClientRect()
      row.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: left + 24, clientY: bottom - 8 }))
      return
    }
    const at = rows.findIndex(({ key }) => key === (event.target as HTMLElement).dataset.row)
    const page = Math.max(1, Math.floor((list.current?.clientHeight ?? 0) / 52) - 1)
    const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: rows.length - 1, PageUp: at - page, PageDown: at + page }[event.key]
    if (at < 0 || to === undefined) return
    event.preventDefault()
    const next = rows[Math.max(0, Math.min(rows.length - 1, to))]
    virtual.scrollToIndex(rows.indexOf(next))
    const row = list.current?.querySelector<HTMLElement>(`button[data-row="${CSS.escape(next.key)}"]`)
    // One that is out of view is drawn first.
    if (row) row.focus()
    else back.current = next.key
    if (next.opens) onStep?.(next.opens)
  }
  return (
    <div ref={list} onKeyDown={step} data-rows aria-label={label} className={cn("soft-edges corner-scrollbar min-h-0 flex-1 overflow-y-scroll", stale && "opacity-60")}>
      <div style={{ height: virtual.getTotalSize() }} className="relative">
        {virtual.getVirtualItems().map(({ index, key, start }) => {
          const row = rows[index]
          const { opens } = row
          const content = (
            <>
              {row.tone && <span className={cn("size-2 shrink-0 rounded-full", row.tone === "warn" ? "bg-peach" : row.tone === "good" ? "bg-success" : "border-[1.5px] border-input")} />}
              <span className="flex min-w-0 flex-1 flex-col text-left">
                <span title={row.name} className="truncate text-ui text-foreground">
                  <bdi>{row.name}</bdi>
                </span>
                <span title={row.detail} className="truncate text-caption text-muted-foreground">
                  {row.detail}
                </span>
                {row.reason && (
                  <span dir="auto" className="text-caption wrap-anywhere select-text">
                    {row.reason}
                  </span>
                )}
              </span>
              {columns && row.aside && (
                <span title={row.aside} className="w-2/5 shrink-0 truncate text-caption text-muted-foreground">
                  <bdi>{row.aside}</bdi>
                </span>
              )}
              {row.count && <span className="shrink-0 tabular-nums text-meta">{row.count}</span>}
            </>
          )
          const className = "ml-2 flex min-h-13 w-[calc(100%-8px)] items-center gap-3 rounded-lg py-2 pr-4 pl-2"
          return (
            <div key={key} ref={virtual.measureElement} data-index={index} style={{ transform: `translateY(${start}px)` }} onContextMenu={(event) => onMenu(event, row.name, row.key)} className="absolute inset-x-0 top-0">
              {/* One that only has a menu is a button too, so that the keyboard reaches it. */}
              {opens || !row.tone ? (
                <button
                  type="button"
                  data-row={row.key}
                  aria-current={row.key === current || undefined}
                  onClick={() => {
                    if (!opens) return
                    from.current = { key: row.key, offset: list.current?.scrollTop ?? 0 }
                    onOpen(opens)
                  }}
                  className={cn(className, "focus-visible:ring-inset aria-current:bg-muted", opens && "hover:bg-hover")}
                >
                  {content}
                </button>
              ) : (
                <div className={className}>{content}</div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
