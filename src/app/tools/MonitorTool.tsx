import { useVirtualizer } from "@tanstack/react-virtual"
import { ArrowDown, Ellipsis, LoaderCircle } from "lucide-react"
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { Machine } from "@/control/store"
import type { ContainerUsage, Process, Space, SystemSample } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { useControl } from "../context"
import { EmptyState } from "../EmptyState"
import { type MenuPoint, PointMenu } from "../PointMenu"
import { sizeOf } from "./docker"
import { END } from "./DockerLogs"
import { SearchField } from "./DockerTool"
import { arrange, containerRows, fullest, isFull, isSwapping, linePath, noHistory, percent, processRows, rate, remember, type Sort, share, type UsageRow, usedOf } from "./monitor"
import { Lost, MachineHeader, type Site, Trouble, useSite } from "./OnMachine"
import { later, waitAfter } from "./retry"

const EVERY = 2000
const SOON = 500
const ROW = 36
const LINE = { width: 64, height: 24 }

/** `containers` is a text when Docker can't tell. */
type Seen = { sample: SystemSample; containers: UsageRow[] | string | null; history: typeof noHistory }

/** Asks for a sample every two seconds while the tool is open. After a failure the last one stays, and it is asked for less often. */
function useSamples({ machine, lost }: Site, withContainers: boolean) {
  const control = useControl()
  const [seen, setSeen] = useState<Seen | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [trying, setTrying] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const failures = useRef(0)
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
    const look = async () => {
      setTrying(failures.current > 0)
      const [sample, usage] = await Promise.all([control.systemSample(machine), withContainers ? control.dockerUsage(machine) : null])
      if (!on) return
      setTrying(false)
      setProblem(sample.ok ? null : sample.error.message)
      if (!sample.ok) {
        callOff = later(look, waitAfter(++failures.current))
        return
      }
      failures.current = 0
      const now = usage?.ok ? usage.value : null
      // A container's share takes two looks, so the first one shows nothing yet and the second comes sooner.
      const first = now !== null && before === null
      const containers = usage && !usage.ok ? usage.error.message : now && before && containerRows(now, before, sample.value.cores)
      before = now ?? before
      missed = usage?.ok === false ? missed + 1 : 0
      // Docker may miss one look without the list leaving.
      const keeps = missed === 1
      setSeen((last) => ({
        sample: sample.value,
        containers: keeps && Array.isArray(last?.containers) ? last.containers : containers,
        history: remember(last?.history ?? noHistory, sample.value),
      }))
      callOff = later(look, first ? SOON : EVERY)
    }
    void look()
    return () => {
      on = false
      callOff()
    }
  }, [control, machine, lost, attempt, withContainers])
  return { seen, problem, trying, retry: () => setAttempt(attempt + 1) }
}

/** Below this height the list needs the room of the charts. */
const LOW = 560

/** What fits in the room below the header. */
function useRoom() {
  const at = useRef<HTMLDivElement>(null)
  const [low, setLow] = useState(false)
  useLayoutEffect(() => {
    const box = at.current
    if (!box) return
    const look = () => setLow(box.clientHeight < LOW)
    look()
    const observer = new ResizeObserver(look)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  return { at, low }
}

type List = "processes" | "containers"

/** What a machine is doing. Another one starts with empty charts, but keeps the list and its order. */
export default function MonitorTool() {
  const [list, setList] = useState<List>("processes")
  const [sort, setSort] = useState<Sort>("cpu")
  const site = useSite()
  return <Monitor key={site.server} {...{ site, list, setList, sort, setSort }} />
}

function Monitor({ site, list, setList, sort, setSort }: { site: Site; list: List; setList(list: List): void; sort: Sort; setSort(sort: Sort): void }) {
  const control = useControl()
  const [query, setQuery] = useState("")
  const { machine, lost } = site
  const { at, low } = useRoom()
  const { seen, problem, trying, retry } = useSamples(site, list === "containers")

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented) control.showTerminal()
  }
  return (
    // Keys pressed in a menu or a dialog bubble up to here too, but not as its own.
    <div className="contents" onKeyDown={(event) => event.currentTarget.contains(event.target as Node) && onKeyDown(event)}>
      <MachineHeader title="Monitor" name={machine.name} usable={!lost} status={lost ? "Not connected" : problem ? "Retrying" : seen ? `${seen.sample.cores} ${seen.sample.cores === 1 ? "core" : "cores"}` : "Reading"} />
      <div ref={at} className="flex min-h-0 flex-1 flex-col">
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
            <Figures {...seen} low={low} />
            <div className={cn("flex shrink-0 border-t border-b", low ? "items-center" : "flex-col")}>
              <nav aria-label="Monitor lists" className={cn("flex shrink-0 gap-1 pl-2", !low && "pt-2")}>
                {(["processes", "containers"] as const).map((id) => (
                  <Button key={id} variant="ghost" size="row" aria-pressed={id === list} onClick={() => setList(id)} className="px-2">
                    {id === "processes" ? "Processes" : "Containers"}
                  </Button>
                ))}
              </nav>
              <SearchField label={`Filter ${list}`} value={query} onChange={setQuery} className={cn("border-b-0", low && "min-w-0 flex-1")} />
            </div>
            <Usage key={list} machine={machine} lost={lost !== null} rows={list === "processes" ? processRows(seen.sample.processes) : seen.containers} sort={sort} onSort={setSort} query={query} />
            {lost && <Lost text={lost} below />}
            {!lost && problem && <Trouble text={problem} trying={trying} onRetry={retry} />}
          </>
        )}
      </div>
    </div>
  )
}

function Figures({ sample, history, low }: Seen & { low: boolean }) {
  const { memory, swap, disks } = sample
  const all = disks.map(({ mount, space }) => `${mount}: ${usedOf(space)}`).join("\n")
  return (
    <dl className={cn("shrink-0", low ? "grid grid-cols-2 py-1" : "py-2")}>
      <Figure name="CPU" value={percent(sample.cpu)} values={history.cpu} top={100} low={low} />
      <Figure name="Memory" value={percent(share(memory))} detail={`${usedOf(memory)}${swap.used > 0 ? `, swap ${sizeOf(swap.used)}` : ""}`} values={history.memory} top={100} low={low} />
      <Figure name="Network" value={rate(sample.received + sample.sent)} detail={`${rate(sample.received)} in, ${rate(sample.sent)} out`} values={history.network} top={100_000} low={low} />
      <Figure name="Disk" value={rate(sample.diskRead + sample.diskWritten)} detail={`${rate(sample.diskRead)} read, ${rate(sample.diskWritten)} written`} values={history.disk} top={1_000_000} low={low} />
      {fullest(disks, true).map(({ mount, space }) => (
        <Fill key={mount} name={mount} space={space} warns={isFull(space)} title={all} />
      ))}
      {isSwapping(swap) && <Fill name="Swap" space={swap} warns />}
    </dl>
  )
}

/** How full something is. It has the whole width, so that its name can be read. */
const Fill = ({ name, space, warns, title }: { name: string; space: Space; warns: boolean; title?: string }) => (
  <div data-fill={name} title={title} className="col-span-full flex h-7 items-center gap-2 px-4">
    <dt className="flex min-w-0 flex-1 items-center gap-2 text-label">
      <span className="truncate">{name}</span>
      {warns && <span className="size-2 shrink-0 rounded-full bg-peach" />}
    </dt>
    <dd className="shrink-0 text-caption text-muted-foreground">{usedOf(space)}</dd>
    <dd className="shrink-0 font-mono text-meta">{percent(share(space))} full</dd>
  </div>
)

/** In little room only the number stays, and the rest is in its tooltip. */
function Figure({ name, value, detail, values, top, low }: { name: string; value: string; detail?: string; values: number[]; top: number; low: boolean }) {
  return (
    <div data-figure={name} title={detail} className={cn("flex items-center px-4", low ? "h-7 gap-2" : "h-10 gap-3")}>
      <dt className="flex min-w-0 flex-1 flex-col">
        <span className="text-label">{name}</span>
        {detail && !low && <span className="truncate text-caption text-muted-foreground">{detail}</span>}
      </dt>
      {!low && (
        <svg aria-hidden="true" data-chart viewBox={`0 0 ${LINE.width} ${LINE.height}`} className="h-6 w-16 shrink-0 overflow-visible">
          <path d={linePath(values, top, LINE.width, LINE.height)} fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      )}
      <dd className={cn("shrink-0 text-right font-mono text-meta", !low && "w-18")}>{value}</dd>
    </div>
  )
}

type ProcessMenu = MenuPoint & { align: "start" | "end"; process: Process }

function Usage({ machine, lost, rows: given, sort, onSort, query }: { machine: Machine; lost: boolean; rows: UsageRow[] | string | null; sort: Sort; onSort(sort: Sort): void; query: string }) {
  const control = useControl()
  const list = useRef<HTMLDivElement>(null)
  const rows = typeof given === "string" ? null : given
  const [pointed, setPointed] = useState(false)
  const [focused, setFocused] = useState(false)
  /** Of the list and not of a row, which may leave while it is open. The process is the one shown when it opened. */
  const [menu, setMenu] = useState<ProcessMenu | null>(null)
  const end = (force: boolean) => menu && void control.endProcess(machine, menu.process, force).then((result) => control.report(result))
  const held = pointed || focused || menu !== null
  const places = useRef<string[]>([])
  // Rows hold still while they are used, so a click or a key lands on what was aimed at.
  const shown = useMemo(() => arrange(rows ?? [], sort, query, held ? places.current : null), [rows, sort, query, held])
  useEffect(() => {
    places.current = shown.map(({ key }) => key)
  }, [shown])
  const virtual = useVirtualizer({ count: shown.length, getScrollElement: () => list.current, estimateSize: () => ROW, getItemKey: (index) => shown[index].key, paddingEnd: END, overscan: 6 })

  const note = typeof given === "string" ? given : rows === null ? (lost ? "Containers weren’t read before the connection closed." : "Reading containers") : query.trim() ? `Nothing matches “${query.trim()}”.` : "No container is running."
  return (
    <>
      <div className="flex h-8 shrink-0 items-center gap-1 border-b pr-2 pl-4 text-caption text-muted-foreground">
        <span className="flex-1">Name</span>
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
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className="corner-scrollbar min-h-0 flex-1 overflow-y-scroll"
        >
          <div style={{ height: virtual.getTotalSize() }} className="relative">
            {virtual.getVirtualItems().map(({ index, key, start }) => (
              <div
                key={key}
                data-row
                onContextMenu={({ clientX, clientY }) => {
                  const { process } = shown[index]
                  if (process?.canEnd && !lost) setMenu({ x: clientX, y: clientY, align: "start", process })
                }}
                style={{ transform: `translateY(${start}px)` }}
                className={cn("absolute inset-x-0 top-0 flex h-9 items-center gap-1 pl-4", !lost && "hover:bg-hover")}
              >
                <UsageLine row={shown[index]} lost={lost} onMore={setMenu} />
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
          { label: "Force to end", run: () => end(true) },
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
function UsageLine({ row: { name, cpu, memory, process }, lost, onMore }: { row: UsageRow; lost: boolean; onMore(menu: ProcessMenu): void }) {
  return (
    <>
      <span title={process ? `${name}, process ${process.pid}` : name} className="min-w-0 flex-1 truncate text-ui">
        {name}
      </span>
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
    </>
  )
}
