import { LoaderCircle } from "lucide-react"
import { type KeyboardEvent, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { ContainerUsage, SystemSample } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { useControl } from "../context"
import { EmptyState } from "../EmptyState"
import { SearchField } from "./DockerTool"
import { containerRows, processRows, type UsageRow, upFor } from "./monitor"
import { Figures } from "./monitor/Figures"
import { type History, type Reach, record, SPAN } from "./monitor/history"
import { useRoom } from "./room"
import { Lost, MachineHeader, type Site, Trouble, useSite } from "./OnMachine"
import { ProcessList } from "./monitor/ProcessList"
import { BY_CPU, type Order } from "./monitor/tree"
import { later, waitAfter } from "./retry"

const EVERY = 2000
const SOON = 500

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

/** What a machine is doing. Another one has its own charts, but keeps the list, how it is arranged and how far back they go. */
export default function MonitorTool() {
  const [list, setList] = useState<List>("processes")
  const [order, setOrder] = useState<Order>(BY_CPU)
  const [tree, setTree] = useState(false)
  const [range, setRange] = useState<Reach>(SPAN)
  const site = useSite()
  return <Monitor key={site.server} {...{ site, list, setList, order, setOrder, tree, setTree, range, setRange }} />
}

/** From medium on the cores are among the figures. */
const about = ({ cores, uptime }: SystemSample, compact: boolean) => (compact || uptime === null ? `${cores} ${cores === 1 ? "core" : "cores"}` : `up ${upFor(uptime)}`)

type MonitorProps = { site: Site; list: List; setList(list: List): void; order: Order; setOrder(order: Order): void; tree: boolean; setTree(tree: boolean): void; range: Reach; setRange(range: Reach): void }

function Monitor({ site, list, setList, order, setOrder, tree, setTree, range, setRange }: MonitorProps) {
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
                <ProcessList key={list} machine={machine} lost={lost !== null} rows={list === "processes" ? processRows(seen.sample.processes) : seen.containers} order={order} onOrder={setOrder} tree={tree} onTree={setTree} query={query} />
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
