import { defaultRangeExtractor, type Range, useVirtualizer } from "@tanstack/react-virtual"
import { ArrowDown, Ellipsis, LoaderCircle } from "lucide-react"
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { Machine } from "@/control/store"
import type { ContainerUsage, Process, ProcessDetail, SystemSample } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { useControl } from "../context"
import { EmptyState } from "../EmptyState"
import { type MenuPoint, PointMenu } from "../PointMenu"
import { sizeOf } from "./docker"
import { END } from "./DockerLogs"
import { SearchField } from "./DockerTool"
import { arrange, containerRows, percent, processRows, type Sort, type UsageRow, upFor } from "./monitor"
import { Figures } from "./monitor/Figures"
import { type History, type Reach, record, SPAN } from "./monitor/history"
import { useRoom } from "./room"
import { Lost, MachineHeader, type Site, Trouble, useSite } from "./OnMachine"
import { useDetails } from "./monitor/details"
import { later, waitAfter } from "./retry"

const EVERY = 2000
const SOON = 500
const ROW = 36
/** With a line for the command below. */
const TALL = 52

/** `containers` is a text when Docker can't tell. */
type Seen = { sample: SystemSample; containers: UsageRow[] | string | null; history: History }

/** Asks for a sample every two seconds while the tool is open. After a failure the last one stays, and it is asked for less often. */
function useSamples({ machine, server, lost }: Site, withContainers: boolean) {
  const control = useControl()
  const [seen, setSeen] = useState<Seen | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [trying, setTrying] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const failures = useRef(0)
  /** No look has been answered since the monitor opened on this machine. */
  const opened = useRef(true)
  useEffect(() => {
    if (lost) {
      failures.current = 0
      setTrying(false)
      setProblem(null)
      return
    }
    let on = true
    let callOff = () => {}
    let before: ContainerUsage[] | null = null
    let missed = 0
    let looks = 0
    const look = async () => {
      setTrying(failures.current > 0)
      const [sample, usage] = await Promise.all([control.systemSample(machine), withContainers ? control.dockerUsage(machine) : null])
      if (!on) return
      // Only then is an average of the time since the last look about a time it was closed. Any later one is a gap.
      const fresh = opened.current
      opened.current = false
      setTrying(false)
      setProblem(sample.ok ? null : sample.error.message)
      if (!sample.ok) {
        callOff = later(look, waitAfter(++failures.current))
        return
      }
      failures.current = 0
      const now = usage?.ok ? usage.value : null
      // A chart takes two readings and a container's share two looks, so the second comes sooner.
      const first = looks++ === 0 || (now !== null && before === null)
      const containers = usage && !usage.ok ? usage.error.message : now && before && containerRows(now, before, sample.value.cores)
      before = now ?? before
      missed = usage?.ok === false ? missed + 1 : 0
      // Docker may miss one look without the list leaving.
      const keeps = missed === 1
      const history = record(server, fresh ? sample.value : { ...sample.value, away: null }, Date.now())
      setSeen((last) => ({ sample: sample.value, containers: keeps && Array.isArray(last?.containers) ? last.containers : containers, history }))
      callOff = later(look, first ? SOON : EVERY)
    }
    void look()
    return () => {
      on = false
      callOff()
    }
  }, [control, machine, server, lost, attempt, withContainers])
  return { seen, problem, trying, retry: () => setAttempt(attempt + 1) }
}

type List = "processes" | "containers"

/** What a machine is doing. Another one has its own charts, but keeps the list, its order and how far back they go. */
export default function MonitorTool() {
  const [list, setList] = useState<List>("processes")
  const [sort, setSort] = useState<Sort>("cpu")
  const [range, setRange] = useState<Reach>(SPAN)
  const site = useSite()
  return <Monitor key={site.server} {...{ site, list, setList, sort, setSort, range, setRange }} />
}

/** From medium on the cores are among the figures. */
const about = ({ cores, uptime }: SystemSample, compact: boolean) => (compact || uptime === null ? `${cores} ${cores === 1 ? "core" : "cores"}` : `up ${upFor(uptime)}`)

function Monitor({ site, list, setList, sort, setSort, range, setRange }: { site: Site; list: List; setList(list: List): void; sort: Sort; setSort(sort: Sort): void; range: Reach; setRange(range: Reach): void }) {
  const control = useControl()
  const [query, setQuery] = useState("")
  const { machine, lost } = site
  const room = useRoom()
  const wide = room.width === "wide"
  /** The lists and the filter share one line. */
  const joined = room.width === "medium" || (room.low && !wide)
  const { seen, problem, trying, retry } = useSamples(site, list === "containers")

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented) control.showTerminal()
  }
  return (
    // Keys pressed in a menu or a dialog bubble up to here too, but not as its own.
    <div className="contents" onKeyDown={(event) => event.currentTarget.contains(event.target as Node) && onKeyDown(event)}>
      <MachineHeader title="Monitor" name={machine.name} usable={!lost} status={lost ? "Not connected" : problem ? "Retrying" : seen ? about(seen.sample, room.width === "compact") : "Reading"} />
      <div className="flex min-h-0 flex-1 flex-col">
        {lost && !seen ? (
          <Lost text={lost} below={false} />
        ) : problem && !seen ? (
          <div role="alert" className="m-auto">
            <EmptyState title={problem} detail="This tries again by itself.">
              <Button onClick={retry}>Try again</Button>
            </EmptyState>
          </div>
        ) : !seen ? (
          <p role="status" className="m-auto flex items-center gap-2 text-caption text-muted-foreground">
            <LoaderCircle className="size-3.5 animate-spin" />
            Reading {machine.name}
          </p>
        ) : (
          <>
            <div className={cn("flex min-h-0 flex-1", !wide && "flex-col")}>
              <Figures sample={seen.sample} history={seen.history} range={range} onRange={setRange} room={room} current={!lost && !problem} />
              <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", wide && "border-l")}>
                <div className={cn("flex shrink-0 border-t border-b", joined ? "items-center" : "flex-col", wide && "border-t-0")}>
                  <nav aria-label="Monitor lists" className={cn("flex shrink-0 gap-1 pl-2", !joined && "pt-2")}>
                    {(["processes", "containers"] as const).map((id) => (
                      <Button key={id} variant="ghost" size="row" aria-pressed={id === list} onClick={() => setList(id)} className="px-2">
                        {id === "processes" ? "Processes" : "Containers"}
                      </Button>
                    ))}
                  </nav>
                  <SearchField label={`Filter ${list}`} value={query} onChange={setQuery} className={cn("border-b-0", joined && "min-w-0 flex-1")} />
                </div>
                <Usage key={list} machine={machine} lost={lost !== null} rows={list === "processes" ? processRows(seen.sample.processes) : seen.containers} sort={sort} onSort={setSort} query={query} />
              </div>
            </div>
            {lost && <Lost text={lost} below />}
            {!lost && problem && <Trouble text={problem} trying={trying} onRetry={retry} />}
          </>
        )}
      </div>
    </div>
  )
}

type ProcessMenu = MenuPoint & { align: "start" | "end"; process: Process }

function Usage({ machine, lost, rows: given, sort, onSort, query }: { machine: Machine; lost: boolean; rows: UsageRow[] | string | null; sort: Sort; onSort(sort: Sort): void; query: string }) {
  const control = useControl()
  const list = useRef<HTMLDivElement>(null)
  const rows = typeof given === "string" ? null : given
  /** Containers have none. */
  const wide = useRoom().width === "wide"
  const pids = wide && rows?.[0]?.process !== undefined
  /** The row whose command is shown in full. */
  const [open, setOpen] = useState<string | null>(null)
  const [pointed, setPointed] = useState(false)
  const [focused, setFocused] = useState(false)
  /** Of the list and not of a row, which may leave while it is open. The process is the one shown when it opened. */
  const [menu, setMenu] = useState<ProcessMenu | null>(null)
  const end = (force: boolean) => menu && void control.endProcess(machine, menu.process, force).then((result) => control.report(result))
  const held = pointed || focused || menu !== null
  const places = useRef<string[]>([])
  /** Whose user and command are read: the rows in view, or all of them while they are searched. */
  const wanted = useRef<Process[]>([])
  const details = useDetails(machine, () => wanted.current, pids && !lost, !pids)
  // Rows hold still while they are used, so a click or a key lands on what was aimed at.
  const shown = useMemo(() => {
    const more = ({ process }: UsageRow) => {
      const detail = pids && process ? details.of(process) : undefined
      return detail ? [detail.user, detail.command] : []
    }
    return arrange(rows ?? [], sort, query, held ? places.current : null, more)
  }, [rows, sort, query, held, pids, details.read])
  useEffect(() => {
    places.current = shown.map(({ key }) => key)
  }, [shown])
  /** The row with the focus stays, also when a change of the layout leaves it out of view. */
  const [inUse, setInUse] = useState<string | null>(null)
  const used = inUse === null ? -1 : shown.findIndex(({ key }) => key === inUse)
  const rangeExtractor = useCallback((range: Range) => [...new Set([...defaultRangeExtractor(range), ...(used < 0 ? [] : [used])])].sort((a, b) => a - b), [used])
  const virtual = useVirtualizer({ count: shown.length, getScrollElement: () => list.current, estimateSize: () => (pids ? TALL : ROW), getItemKey: (index) => shown[index].key, paddingEnd: END, overscan: 6, rangeExtractor })

  wanted.current = query.trim() ? (rows ?? []).flatMap(({ process }) => process ?? []) : virtual.getVirtualItems().flatMap(({ index }) => shown[index]?.process ?? [])

  const note = typeof given === "string" ? given : rows === null ? (lost ? "Containers weren’t read before the connection closed." : "Reading containers") : query.trim() ? `Nothing matches “${query.trim()}”.` : "No container is running."
  return (
    <>
      <div className="flex h-8 shrink-0 items-center gap-1 border-b pr-2 pl-4 text-caption text-muted-foreground">
        <span className="flex-1">Name</span>
        {pids && <span className="w-20">User</span>}
        {pids && <span className="w-18 text-right">PID</span>}
        <SortButton name="CPU" on={sort === "cpu"} onClick={() => onSort("cpu")} />
        <SortButton name="Memory" on={sort === "memory"} onClick={() => onSort("memory")} />
        <span className="w-8 shrink-0" />
      </div>
      {shown.length === 0 ? (
        <EmptyState title={note} />
      ) : (
        <div
          ref={list}
          data-rows
          // Not entering, which goes unnoticed when a menu closes under the mouse.
          onMouseMove={() => setPointed(true)}
          onMouseLeave={() => setPointed(false)}
          onFocus={({ target }) => {
            setFocused(true)
            setInUse(target.closest<HTMLElement>("[data-row]")?.dataset.row ?? null)
          }}
          onBlur={() => {
            setFocused(false)
            setInUse(null)
          }}
          className="soft-edges corner-scrollbar min-h-0 flex-1 overflow-y-scroll"
        >
          <div style={{ height: virtual.getTotalSize() }} className="relative">
            {virtual.getVirtualItems().map(({ index, key, start }) => (
              <div
                key={key}
                ref={virtual.measureElement}
                data-index={index}
                data-row={key}
                onContextMenu={({ clientX, clientY }) => {
                  const { process } = shown[index]
                  if (process?.canEnd && !lost) setMenu({ x: clientX, y: clientY, align: "start", process })
                }}
                style={{ transform: `translateY(${start}px)` }}
                className={cn("absolute inset-x-0 top-0 pl-4", !lost && "hover:bg-hover")}
              >
                <UsageLine row={shown[index]} wide={pids} detail={pids && shown[index].process ? details.of(shown[index].process) : undefined} open={open === key} onOpen={() => setOpen(open === key ? null : String(key))} lost={lost} onMore={setMenu} />
              </div>
            ))}
          </div>
        </div>
      )}
      <PointMenu
        point={lost ? null : menu}
        align={menu?.align}
        onClose={() => setMenu(null)}
        items={[
          { label: "End process", run: () => end(false) },
          "divider",
          { label: "Force to end", destructive: true, run: () => end(true) },
        ]}
      />
    </>
  )
}

const SortButton = ({ name, on, onClick }: { name: string; on: boolean; onClick(): void }) => (
  <span className="flex w-18 justify-end">
    {/* Its name ends where the numbers do; the room around it reaches past them. */}
    <Button
      variant="ghost"
      size="mini"
      aria-pressed={on}
      title={`Sort by ${name === "CPU" ? name : "memory"}`}
      onClick={onClick}
      className="-mr-1 w-auto gap-1 px-1 text-caption aria-pressed:bg-transparent aria-pressed:hover:bg-hover"
    >
      {on && <ArrowDown />}
      {name}
    </Button>
  </span>
)

/** Only the user's own processes have a menu, which a right click opens too. */
function UsageLine({ row: { name, cpu, memory, process }, wide, detail, open, onOpen, lost, onMore }: { row: UsageRow; /** Processes with their user and command. */ wide: boolean; detail?: ProcessDetail; open: boolean; onOpen(): void; lost: boolean; onMore(menu: ProcessMenu): void }) {
  const title = process ? `${name}, process ${process.pid}` : name
  const line = (
    <div className="flex h-9 items-center gap-1">
      {wide ? (
        <button type="button" aria-expanded={open} title={title} onClick={onOpen} className="h-full min-w-0 flex-1 truncate rounded-sm text-left text-ui">
          <bdi>{name}</bdi>
        </button>
      ) : (
        <span title={title} className="min-w-0 flex-1 truncate text-ui">
          {name}
        </span>
      )}
      {wide && (
        <span title={detail?.user} className="w-20 shrink-0 truncate text-caption text-muted-foreground">
          <bdi>{detail?.user}</bdi>
        </span>
      )}
      {wide && <span className="w-18 shrink-0 text-right font-mono text-meta text-muted-foreground">{process?.pid}</span>}
      <span className={cn("w-18 shrink-0 text-right font-mono text-meta", cpu < 0.05 && "text-muted-foreground")}>{percent(cpu)}</span>
      <span className="w-18 shrink-0 text-right font-mono text-meta">{sizeOf(memory)}</span>
      {process?.canEnd ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label={`More for ${process.name}, process ${process.pid}`}
          title="More"
          disabled={lost}
          focusableWhenDisabled
          onClick={({ currentTarget }) => {
            const { right, bottom } = currentTarget.getBoundingClientRect()
            onMore({ x: right, y: bottom + 4, align: "end", process })
          }}
        >
          <Ellipsis />
        </Button>
      ) : (
        <span className="w-8 shrink-0" />
      )}
    </div>
  )
  if (!wide) return line
  return (
    <div className="pb-1">
      {line}
      {/* Once open its text can be selected, so a click on it does nothing. */}
      <p onClick={open ? undefined : onOpen} dir="ltr" className={cn("-mt-1.5 pr-4 font-mono text-key text-muted-foreground", open ? "corner-scrollbar max-h-40 overflow-y-auto wrap-anywhere select-text" : "h-4 truncate")}>
        <bdi>{detail?.command}</bdi>
      </p>
    </div>
  )
}
