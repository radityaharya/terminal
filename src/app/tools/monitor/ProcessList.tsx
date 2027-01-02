import { defaultRangeExtractor, type Range, useVirtualizer } from "@tanstack/react-virtual"
import { ArrowDown, ArrowUp, ChevronRight, Ellipsis, ListTree } from "lucide-react"
import { type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { Machine } from "@/control/store"
import type { Process, ProcessDetail } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { useControl } from "../../context"
import { EmptyState } from "../../EmptyState"
import { type MenuPoint, PointMenu } from "../../PointMenu"
import { sizeOf } from "../docker"
import { END } from "../DockerLogs"
import { percent, type UsageRow } from "../monitor"
import { useRoom } from "../room"
import { useDetails } from "./details"
import { branched, BY_CPU, clicked, type Column, descends, held, listed, type Order, type Shown } from "./tree"

const ROW = 36
/** With a line for the command below. */
const TALL = 52
/** Deeper ones stand no further in, so that their names stay in view. */
const DEEPEST = 8
const PAGE = 10

type ProcessMenu = MenuPoint & { align: "start" | "end"; key: string; process: Process }

type Props = {
  machine: Machine
  lost: boolean
  /** A text says why there are none. */
  rows: UsageRow[] | string | null
  order: Order
  onOrder(order: Order): void
  /** Each process below the one that started it. */
  tree: boolean
  onTree(tree: boolean): void
  query: string
}

export function ProcessList({ machine, lost, rows: given, order: chosen, onOrder, tree: treeChosen, onTree, query }: Props) {
  const control = useControl()
  const list = useRef<HTMLDivElement>(null)
  const rows = typeof given === "string" ? null : given
  const room = useRoom()
  /** Containers have none. */
  const processes = rows?.[0]?.process !== undefined
  const pids = room.width === "wide" && processes
  const tree = treeChosen && processes
  // A column that isn't there can't be what the list is sorted by.
  const order = !pids && (chosen.by === "user" || chosen.by === "pid") ? BY_CPU : chosen
  /** The branches of the tree that are closed. */
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  /** The row whose command is shown in full. */
  const [open, setOpen] = useState<string | null>(null)
  const [pointed, setPointed] = useState(false)
  const [focused, setFocused] = useState(false)
  /** Of the list and not of a row, which may leave while it is open. The process is the one shown when it opened. */
  const [menu, setMenu] = useState<ProcessMenu | null>(null)
  const end = (force: boolean) => menu && void control.endProcess(machine, menu.process, force).then((result) => control.report(result))
  const holds = pointed || focused || menu !== null
  /** Whose user and command are read: the rows in view, or all of them while they are searched or sorted by user. */
  const wanted = useRef<Process[]>([])
  const details = useDetails(machine, () => wanted.current, pids && !lost, !pids)
  const detailOf = (row: UsageRow) => (pids && row.process ? details.of(row.process) : undefined)

  const view = JSON.stringify([order, tree, query])
  const last = useRef<{ view: string; closed: ReadonlySet<string>; rows: Shown[] } | null>(null)
  // Rows hold still while they are used, so a click or a key lands on what was aimed at.
  const shown = useMemo(() => {
    const known = {
      more: (row: UsageRow) => {
        const detail = detailOf(row)
        return detail ? [detail.user, detail.command] : []
      },
      user: (row: UsageRow) => detailOf(row)?.user ?? "",
    }
    const fresh = tree ? branched(rows ?? [], order, query, closed, known) : listed(rows ?? [], order, query, known)
    const before = last.current
    if (!holds || before?.view !== view) return fresh
    const opened = [...before.closed].find((key) => !closed.has(key)) ?? null
    return held(before.rows, fresh, new Set(rows?.map(({ key }) => key)), opened)
  }, [rows, view, closed, holds, pids, details.read])
  useEffect(() => {
    last.current = { view, closed, rows: shown }
  })

  /** The row the keys act on. */
  const [cursor, setCursor] = useState<string | null>(null)
  const found = cursor === null ? -1 : shown.findIndex(({ key }) => key === cursor)
  const at = Math.max(0, found)
  /** It stays rendered, also out of view, so that it keeps the keyboard. */
  const rangeExtractor = useCallback((range: Range) => [...new Set([...defaultRangeExtractor(range), ...(found < 0 ? [] : [found])])].sort((a, b) => a - b), [found])
  const virtual = useVirtualizer({ count: shown.length, getScrollElement: () => list.current, estimateSize: () => (pids ? TALL : ROW), getItemKey: (index) => shown[index].key, paddingEnd: END, overscan: 6, rangeExtractor })
  const rowAt = (key: string) => list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`)
  /** A key moved the cursor, and the keyboard goes with it once the row is there. */
  const take = useRef(false)
  useLayoutEffect(() => {
    if (!take.current || cursor === null) return
    take.current = false
    rowAt(cursor)?.focus({ preventScroll: true })
  })
  const go = (index: number) => {
    const next = shown[Math.min(shown.length - 1, Math.max(0, index))]
    if (!next) return
    take.current = true
    setCursor(next.key)
    virtual.scrollToIndex(shown.indexOf(next))
  }

  const inView = virtual.getVirtualItems().flatMap(({ index }) => shown[index]?.process ?? [])
  // Those in view come first, as one asking answers only so many.
  wanted.current = query.trim() || order.by === "user" ? [...new Set([...inView, ...(rows ?? []).flatMap(({ process }) => process ?? [])])] : inView

  /** The command of one process that is open where rows show none. It is let go when it closes. */
  const [asked, setAsked] = useState<{ key: string; command: string } | null>(null)
  useEffect(() => {
    setAsked(null)
    const process = rows?.find(({ key }) => key === open)?.process
    if (pids || open === null || !process) return
    let on = true
    void control.processDetails(machine, [{ pid: process.pid, started: process.started }]).then((result) => {
      if (!on) return
      control.report(result)
      if (result.ok) setAsked({ key: open, command: result.value[0]?.command || "It has no command line, or has ended." })
    })
    return () => {
      on = false
    }
  }, [open, pids])
  const showCommand = (key: string) => setOpen(open === key ? null : key)
  const toggle = (key: string) =>
    setClosed((closed) => {
      const next = new Set(closed)
      if (!next.delete(key)) next.add(key)
      return next
    })
  const openMenu = (row: Shown, point: MenuPoint, align: "start" | "end") => {
    if (!row.process || row.gone || lost) return
    setCursor(row.key)
    setMenu({ ...point, align, key: row.key, process: row.process })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const { key, ctrlKey, altKey, metaKey, shiftKey } = event
    const element = (event.target as HTMLElement).closest<HTMLElement>("[data-row]")
    const index = shown.findIndex((row) => row.key === element?.dataset.row)
    const row = shown[index]
    if (!row || ctrlKey || altKey || metaKey) return
    if (key === "ContextMenu" || (key === "F10" && shiftKey) || (key === "Enter" && event.target === element)) {
      const { left, bottom } = element!.getBoundingClientRect()
      openMenu(row, { x: left + 16, y: bottom }, "start")
    } else if (shiftKey) return
    else if (key === "ArrowDown") go(index + 1)
    else if (key === "ArrowUp") go(index - 1)
    else if (key === "Home") go(0)
    else if (key === "End") go(shown.length - 1)
    else if (key === "PageDown") go(index + PAGE)
    else if (key === "PageUp") go(index - PAGE)
    else if (tree && key === "ArrowRight") {
      if (row.open === false) toggle(row.key)
      else if (row.open) go(index + 1)
    } else if (tree && key === "ArrowLeft") {
      if (row.open && !query.trim()) toggle(row.key)
      else {
        const parent = shown.findLastIndex((other, before) => before < index && other.depth < row.depth)
        if (parent >= 0) go(parent)
      }
    } else return
    event.preventDefault()
  }

  const note = typeof given === "string" ? given : rows === null ? (lost ? "Containers weren’t read before the connection closed." : "Reading containers") : query.trim() ? `Nothing matches “${query.trim()}”.` : "No container is running."
  const sort = (by: Column) => ({ order, by, onClick: () => onOrder(clicked(order, by)) })
  return (
    <>
      <div className="flex h-8 shrink-0 items-center gap-1 border-b pr-2 pl-4 text-caption text-muted-foreground">
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <SortButton name="Name" title="Sort by name" {...sort("name")} />
          {processes && (
            <Button variant="ghost" size="mini" aria-pressed={tree} title={tree ? "Show as a list" : "Show what started what"} onClick={() => onTree(!tree)} className="w-auto gap-1 px-1 text-caption">
              <ListTree />
              Tree
            </Button>
          )}
        </span>
        {pids && (
          <span className="flex w-20">
            <SortButton name="User" title="Sort by user" {...sort("user")} />
          </span>
        )}
        {pids && (
          <span className="flex w-18 justify-end">
            <SortButton name="PID" title="Sort by process number" end {...sort("pid")} />
          </span>
        )}
        <span className="flex w-18 justify-end">
          <SortButton name="CPU" title="Sort by CPU" end {...sort("cpu")} />
        </span>
        <span className="flex w-18 justify-end">
          <SortButton name="Memory" title="Sort by memory" end {...sort("memory")} />
        </span>
        <span className="w-8 shrink-0" />
      </div>
      {shown.length === 0 ? (
        <EmptyState title={note} />
      ) : (
        <div
          ref={list}
          data-rows
          role={tree ? "treegrid" : "grid"}
          aria-label={processes ? "Processes" : "Containers"}
          aria-rowcount={shown.length}
          onKeyDown={onKeyDown}
          // A click leaves the keyboard where it is, and takes it along only within the list.
          onMouseDown={(event) => {
            const target = event.target as HTMLElement
            if (target.closest(".select-text")) return
            event.preventDefault()
            if (event.currentTarget.contains(document.activeElement)) target.closest<HTMLElement>("[data-row]")?.focus({ preventScroll: true })
          }}
          // Not entering, which goes unnoticed when a menu closes under the mouse.
          onMouseMove={() => setPointed(true)}
          onMouseLeave={() => setPointed(false)}
          onFocus={({ target }) => {
            setFocused(true)
            setCursor(target.closest<HTMLElement>("[data-row]")?.dataset.row ?? null)
          }}
          onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setFocused(false)}
          className="soft-edges corner-scrollbar min-h-0 flex-1 overflow-y-scroll"
        >
          <div style={{ height: virtual.getTotalSize() }} className="relative">
            {virtual.getVirtualItems().map(({ index, key, start }) => {
              const row = shown[index]
              const detail = detailOf(row)
              return (
                <div
                  key={key}
                  ref={virtual.measureElement}
                  role="row"
                  aria-rowindex={index + 1}
                  aria-level={tree ? row.depth + 1 : undefined}
                  aria-expanded={tree ? row.open : undefined}
                  aria-selected={row.key === cursor}
                  tabIndex={index === at ? 0 : -1}
                  data-index={index}
                  data-row={key}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    openMenu(row, { x: event.clientX, y: event.clientY }, "start")
                  }}
                  style={{ transform: `translateY(${start}px)` }}
                  className={cn("absolute top-0 right-0 left-2 rounded-lg pl-2 -outline-offset-2 aria-selected:bg-hover", !lost && "hover:bg-hover")}
                >
                  <div role="gridcell">
                    <UsageLine
                      row={row}
                      wide={pids}
                      tree={tree}
                      detail={detail}
                      command={pids ? detail?.command : asked?.key === row.key ? asked.command : open === row.key ? "Reading" : undefined}
                      open={open === row.key}
                      lost={lost}
                      onOpen={() => showCommand(row.key)}
                      onToggle={() => toggle(row.key)}
                      onMore={(point) => openMenu(row, point, "end")}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
      <PointMenu
        point={lost ? null : menu}
        align={menu?.align}
        onClose={() => setMenu(null)}
        items={[
          { label: open !== null && open === menu?.key ? "Hide command" : "Full command", run: () => menu && showCommand(menu.key) },
          ...(menu?.process.canEnd ? ["divider" as const, { label: "End process", run: () => end(false) }, { label: "Force to end", destructive: true, run: () => end(true) }] : []),
        ]}
      />
    </>
  )
}

/** Its name ends where the column does; the room around it reaches past that. */
const SortButton = ({ name, title, order, by, end = false, onClick }: { name: string; title: string; order: Order; by: Column; end?: boolean; onClick(): void }) => {
  const on = order.by === by
  const Arrow = descends(order) ? ArrowDown : ArrowUp
  return (
    <Button
      variant="ghost"
      size="mini"
      aria-pressed={on}
      title={title}
      onClick={onClick}
      className={cn("w-auto gap-1 px-1 text-caption aria-pressed:bg-transparent aria-pressed:hover:bg-hover", end ? "-mr-1" : "-ml-1")}
    >
      {on && end && <Arrow />}
      {name}
      {on && !end && <Arrow />}
    </Button>
  )
}

type LineProps = {
  row: Shown
  /** Processes with their user and command. */
  wide: boolean
  tree: boolean
  detail?: ProcessDetail
  command?: string
  open: boolean
  lost: boolean
  onOpen(): void
  onToggle(): void
  onMore(point: MenuPoint): void
}

/** Only the user's own processes have a button for the menu. A right click and Enter open it on any. */
function UsageLine({ row: { name, cpu, memory, process, depth, open: branch, gone }, wide, tree, detail, command, open, lost, onOpen, onToggle, onMore }: LineProps) {
  const title = process ? `${name}, process ${process.pid}${gone ? ", ended" : ""}` : name
  const line = (
    <div className={cn("flex h-9 items-center gap-1", gone && "text-muted-foreground")}>
      <span className="flex h-full min-w-0 flex-1 items-center gap-1" style={tree ? { paddingLeft: Math.min(depth, DEEPEST) * 12 } : undefined}>
        {tree &&
          (branch === undefined ? (
            <span className="w-4 shrink-0" />
          ) : (
            <button type="button" tabIndex={-1} aria-label={`${branch ? "Close" : "Open"} ${name}`} onClick={onToggle} className="grid h-full w-4 shrink-0 place-items-center rounded-sm text-muted-foreground hover:text-foreground">
              <ChevronRight className={cn("size-3.5", branch && "rotate-90")} />
            </button>
          ))}
        {wide ? (
          <button type="button" tabIndex={-1} aria-expanded={open} title={title} onClick={onOpen} className="h-full min-w-0 flex-1 truncate rounded-sm text-left text-ui">
            <bdi>{name}</bdi>
          </button>
        ) : (
          <span title={title} className="min-w-0 flex-1 truncate text-ui">
            <bdi>{name}</bdi>
          </span>
        )}
      </span>
      {wide && (
        <span title={detail?.user} className="w-20 shrink-0 truncate text-caption text-muted-foreground">
          <bdi>{detail?.user}</bdi>
        </span>
      )}
      {wide && <span className="w-18 shrink-0 text-right tabular-nums text-meta text-muted-foreground">{process?.pid}</span>}
      {gone ? (
        <span className="w-37 shrink-0 text-right text-caption">Ended</span>
      ) : (
        <>
          <span title={branch === false ? "With all below it" : undefined} className={cn("w-18 shrink-0 text-right tabular-nums text-meta", cpu < 0.05 && "text-muted-foreground")}>
            {percent(cpu)}
          </span>
          <span title={branch === false ? "With all below it. Memory that processes share is counted for each." : undefined} className="w-18 shrink-0 text-right tabular-nums text-meta">
            {sizeOf(memory)}
          </span>
        </>
      )}
      {process?.canEnd && !gone ? (
        <Button
          variant="ghost"
          size="icon"
          tabIndex={-1}
          aria-label={`More for ${process.name}, process ${process.pid}`}
          title="More"
          disabled={lost}
          focusableWhenDisabled
          onClick={({ currentTarget }) => {
            const { right, bottom } = currentTarget.getBoundingClientRect()
            onMore({ x: right, y: bottom + 4 })
          }}
        >
          <Ellipsis />
        </Button>
      ) : (
        <span className="w-8 shrink-0" />
      )}
    </div>
  )
  if (!wide && !open) return line
  return (
    <div className="pb-1">
      {line}
      {/* Once open its text can be selected, so a click on it does nothing. */}
      <p onClick={open ? undefined : onOpen} dir="ltr" className={cn("-mt-1.5 pr-4 font-mono text-key text-muted-foreground", open ? "corner-scrollbar max-h-40 overflow-y-auto wrap-anywhere select-text" : "h-4 truncate")}>
        <bdi>{command}</bdi>
      </p>
    </div>
  )
}
