import { ChevronDown, LoaderCircle } from "lucide-react"
import { type KeyboardEvent, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { ContainerUsage, Service, SystemSample } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { useControl } from "../context"
import { EmptyState } from "../EmptyState"
import { type MenuPoint, PointMenu } from "../PointMenu"
import { SearchField } from "./DockerTool"
import { containerRows, processRows, type UsageRow, upFor } from "./monitor"
import { Figures } from "./monitor/Figures"
import { type History, type Reach, record, SPAN } from "./monitor/history"
import { useRoom } from "./room"
import { Lost, MachineHeader, type Site, Trouble, useSite } from "./OnMachine"
import { ProcessList } from "./monitor/ProcessList"
import { Services } from "./monitor/ServiceList"
import { usePoll } from "./monitor/services"
import { BY_CPU, type Order } from "./monitor/tree"
import { later, waitAfter } from "./retry"

const EVERY = 2000
const SOON = 500
/** Failed services are looked for this often, and all of them while they are listed. */
const FAILED_EVERY = 30_000
const LISTED_EVERY = 10_000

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

type List = "processes" | "containers" | "services"
const NAMES: Record<List, string> = { processes: "Processes", containers: "Containers", services: "Services" }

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
  const failed = usePoll(() => control.serviceList(machine, false), FAILED_EVERY, !lost, "failed")
  const [service, setService] = useState<Service | null>(null)
  const all = usePoll(() => control.serviceList(machine, true), LISTED_EVERY, !lost && list === "services" && !service, "all")
  // Without systemd there are none, and nothing speaks of them.
  const services = failed.value != null
  const shownList = list === "services" && !services ? "processes" : list
  /** While they are listed, that list knows more than the last look for failed ones. */
  const broken = (shownList === "services" && all.value ? all.value : failed.value)?.services.filter(({ state }) => state === "failed").length ?? 0
  const lists: List[] = services ? ["processes", "containers", "services"] : ["processes", "containers"]
  /** A low and narrow tool has no room for all of them beside the filter. */
  const menu = services && room.low && room.width === "compact"
  const [choosing, setChoosing] = useState<MenuPoint | null>(null)
  const choose = (id: List) => {
    setService(null)
    setList(id)
  }
  const named = (id: List) => (id === "services" && broken > 0 ? `${NAMES[id]}, ${broken} failed` : NAMES[id])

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
                    {menu ? (
                      <Button
                        variant="ghost"
                        size="row"
                        aria-haspopup="menu"
                        onClick={({ currentTarget }) => {
                          const { left, bottom } = currentTarget.getBoundingClientRect()
                          setChoosing({ x: left, y: bottom + 4 })
                        }}
                        className="gap-1 px-2"
                      >
                        {NAMES[shownList]}
                        {broken > 0 && <span role="img" aria-label={`${broken} services failed`} className="size-2 rounded-full bg-peach" />}
                        <ChevronDown />
                      </Button>
                    ) : (
                      lists.map((id) => (
                        <Button key={id} variant="ghost" size="row" aria-pressed={id === shownList} title={id === "services" ? named(id) : undefined} onClick={() => choose(id)} className="gap-1 px-2">
                          {NAMES[id]}
                          {id === "services" && broken > 0 && (
                            <span className="flex items-center gap-1 text-caption">
                              <span className="size-2 rounded-full bg-peach" />
                              {broken}
                              <span className="sr-only">failed</span>
                            </span>
                          )}
                        </Button>
                      ))
                    )}
                  </nav>
                  {/* One open service leaves nothing to filter. */}
                  {!(shownList === "services" && service) && <SearchField label={`Filter ${shownList}`} value={query} onChange={setQuery} className={cn("border-b-0", joined && "min-w-0 flex-1")} />}
                </div>
                {shownList === "services" ? (
                  <Services machine={machine} lost={lost !== null} services={all.value?.services} problem={all.problem} onRetry={all.retry} query={query} open={service} onOpen={setService} troubled={problem !== null} root={failed.value?.root ?? false} onActed={() => (failed.retry(), all.retry())} />
                ) : (
                  <ProcessList key={shownList} machine={machine} lost={lost !== null} rows={shownList === "processes" ? processRows(seen.sample.processes) : seen.containers} order={order} onOrder={setOrder} tree={tree} onTree={setTree} query={query} />
                )}
              </div>
            </div>
            <PointMenu point={choosing} onClose={() => setChoosing(null)} items={lists.map((id) => ({ label: named(id), run: () => choose(id) }))} />
            {lost && <Lost text={lost} below />}
            {!lost && problem && <Trouble text={problem} trying={trying} onRetry={retry} />}
          </>
        )}
      </div>
    </div>
  )
}
