import { useQuery } from "@tanstack/react-query"
import { useVirtualizer } from "@tanstack/react-virtual"
import { ArrowLeft, ChevronDown, CirclePlay, CircleStop, Ellipsis, LoaderCircle, Search, SquareTerminal, X } from "lucide-react"
import { type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { busyKey, HERE } from "@/control/store"
import type { DockerAction, DockerContainer, DockerKind, DockerState, NodeChange, ServiceChange, SwarmNode, SwarmService } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { visible } from "@/ai/diff"
import { useApp, useControl } from "../context"
import { EmptyState } from "../EmptyState"
import { type MenuItem, type MenuPoint, PointMenu } from "../PointMenu"
import { type DockerRow, isUp, type Listed, nowOf, rowsOf } from "./docker"
import { DockerLogs, END } from "./DockerLogs"
import { Lost, MachineHeader, type Site, Trouble, useSite } from "./OnMachine"
import { later, MOST, waitAfter } from "./retry"
import { useRoom } from "./room"
import { type Leads, type Opened, type SwarmKind, overviewRows, pastTask, stackServices, storedRows, swarmRows, tailFor, taskRows, timeOf, troubleOf, workerNote } from "./swarm"
import { type Spot, SwarmList, useSwarm, useTasks, useVault } from "./SwarmList"
import { NodeButtons, nodeItems, ServiceButtons, serviceItems, ServiceViews, useChange, useNodeChange, StackButtons, stackItems, useStackRemoval } from "./SwarmService"

const KINDS: { kind: Listed; name: string; none: string; hint: string }[] = [
  { kind: "container", name: "Containers", none: "No containers yet", hint: "Containers you start show up here by themselves." },
  { kind: "image", name: "Images", none: "No images yet", hint: "Images you build or download show up here by themselves." },
  { kind: "volume", name: "Volumes", none: "No volumes yet", hint: "Volumes you create show up here by themselves." },
  { kind: "network", name: "Networks", none: "No networks yet", hint: "Networks you create show up here by themselves." },
]
type Kind = Listed | SwarmKind
const SWARM: { kind: SwarmKind; name: string; none: string; hint: string }[] = [
  { kind: "services", name: "Services", none: "No services yet", hint: "Services you create show up here by themselves." },
  { kind: "stacks", name: "Stacks", none: "No stacks yet", hint: "Stacks you deploy show up here by themselves." },
  { kind: "nodes", name: "Nodes", none: "No nodes", hint: "The machines of the swarm show up here." },
  { kind: "secrets", name: "Secrets", none: "No secrets yet", hint: "Secrets of the swarm show up here by themselves." },
  { kind: "configs", name: "Configs", none: "No configs yet", hint: "Configs of the swarm show up here by themselves." },
]
/** The lists that a narrow tool keeps under “More”. */
const FURTHER = [...KINDS.slice(1), ...SWARM.slice(3)]
const isSwarm = (kind: Kind | null): kind is SwarmKind => SWARM.some((item) => item.kind === kind)
/** The list last used on each server, until the app closes. */
const used = new Map<string, Kind>()
const HEADING = 36
/** 52 and the line below. */
const ROW = 53
/** A project starting up reports dozens of changes at once. */
const SETTLE = 200
/** How long a whole project can still be spared after a slip, in time to read what is about to happen. */
const GRACE = 5000

/** The lists, looked at again whenever Docker says something changed. While it can't be reached they stay, and it is tried again. Nothing runs once the tool closes. */
function useDocker({ machine, server, lost }: Site) {
  const control = useControl()
  const [attempt, setAttempt] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const [trying, setTrying] = useState(false)
  const failures = useRef(0)
  const { data, dataUpdatedAt, refetch } = useQuery({
    queryKey: ["docker", server],
    enabled: false,
    // This computer's Docker is there without a network too.
    networkMode: "always",
    queryFn: async () => {
      if (lost) throw new Error(lost)
      const state = await control.dockerState(machine)
      if (!state.ok) throw new Error(state.error.message)
      return state.value
    },
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: every attempt connects again.
  useEffect(() => {
    if (lost) {
      failures.current = 0
      setTrying(false)
      setProblem(null)
      return
    }
    const opened = Date.now()
    let over = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let callOff = () => {}
    let first = true
    setTrying(failures.current > 0)
    const end = () => {
      over = true
      clearTimeout(timer)
      stop()
    }
    const fail = (message: string) => {
      if (over) return
      end()
      // A connection that opens and breaks off right away counts as failing too.
      if (Date.now() - opened > MOST) failures.current = 0
      setTrying(false)
      setProblem(message)
      callOff = later(() => setAttempt((attempt) => attempt + 1), waitAfter(++failures.current))
    }
    const look = async () => {
      const { error } = await refetch()
      if (over) return
      if (error) return fail(error.message)
      setTrying(false)
      setProblem(null)
    }
    const stop = control.followDocker(machine, (event) => {
      if (event.type === "ended") fail(event.error ?? "Docker stopped.")
      if (event.type !== "changed") return
      if (first) void look()
      else
        timer ??= setTimeout(() => {
          timer = undefined
          void look()
        }, SETTLE)
      first = false
    })
    return () => {
      end()
      callOff()
    }
  }, [control, machine, lost, refetch, attempt])
  return { state: data, looked: dataUpdatedAt, problem, trying, refetch, retry: () => setAttempt(attempt + 1) }
}

const On = createContext(HERE)
/** When the lists shown were read, a way to read them again, and whether their server is lost. */
const Look = createContext({ looked: 0, lost: false, stale: false, refetch: async () => ({ dataUpdatedAt: 0 }) })
type OpenMenu = MenuPoint & { align: "start" | "end"; items: MenuItem[]; /** It only chooses what is shown, so it works on a lost server too. */ views?: boolean }
/** Of the tool and not of a row, which may leave or change while its menu is open. */
const ShowMenu = createContext((_menu: OpenMenu) => {})
/** Something that begins in a moment unless it is cancelled. */
type Held = { id: string; text: string; /** Said when it is called off without being asked. */ spared: string; run(): void }
const Hold = createContext({ held: [] as Held[], hold: (_held: Held) => {} })

/** Another machine starts from the beginning, but not another connection to the same one. */
export default function DockerTool() {
  const site = useSite()
  return (
    <On value={site.machine}>
      <Docker key={site.server} {...site} />
    </On>
  )
}

function Docker(site: Site) {
  const { machine, lost } = site
  const control = useControl()
  const { width } = useRoom()
  /** The service whose number of replicas was asked for from its row. */
  const [scaling, setScaling] = useState<string | null>(null)
  const { state, looked, problem, trying, refetch, retry } = useDocker(site)
  // While the lists can't be read anew they are old, and nothing shown in them is acted on.
  const stale = lost !== null || problem !== null
  const look = useMemo(() => ({ looked, lost: lost !== null, stale, refetch }), [looked, lost, stale, refetch])
  /** `null` until one was chosen here: services for a manager, and else containers. */
  const [chosen, setChosen] = useState<Kind | null>(() => used.get(site.server) ?? null)
  const [query, setQuery] = useState("")
  /** What is open in the swarm, the last on top. */
  const [path, setPath] = useState<Opened[]>([])
  /** Where each list of the swarm was left, the list itself first. */
  const spots = useRef<{ current: Spot | undefined }[]>([])
  const spot = (depth: number) => (spots.current[depth] ??= { current: undefined })
  const [troubled, setTroubled] = useState(false)
  const reachable = lost === null && problem === null
  const listed = path.length > 0 || chosen === null || isSwarm(chosen)
  // The swarm is read after the first lists, which show that Docker answers. Only later ones say that it may have changed.
  const firstLook = useRef(looked)
  firstLook.current ||= looked
  const { swarm, problem: swarmProblem, looked: swarmLooked, refetch: lookAtSwarm } = useSwarm(site, reachable, listed, looked === firstLook.current ? 0 : looked)
  const manager = swarm?.type === "manager" ? swarm : null
  const kind: Kind = chosen === null ? (manager ? "services" : "container") : isSwarm(chosen) && swarm && !manager ? "container" : chosen
  /** Better a moment of waiting than a list that jumps to another. */
  const deciding = reachable && (chosen === null || isSwarm(chosen)) && swarm === undefined && swarmProblem === null
  const top = manager ? path.at(-1) : undefined
  /** The task that the opened service's log is narrowed to. */
  const [only, setOnly] = useState<string | null>(null)
  /** Its name, which outlives the task. */
  const onlyNamed = useRef("")
  /** How often a task was chosen from the list. */
  const [picked, setPicked] = useState(0)
  /** The service was reached with the arrows, so its log waits until they rest. */
  const [stepped, setStepped] = useState(false)
  const service = top?.type === "service" ? top.id : null
  const { tasks: newer, looked: tasksLooked, problem: tasksProblem } = useTasks(site, service, reachable)
  const choose = (next: Kind) => {
    from.current = null
    spots.current = []
    used.set(site.server, next)
    setChosen(next)
    setTroubled(false)
    setPath([])
    setOpen(null)
  }
  /** The container whose log is open, as it was then. */
  const [open, setOpen] = useState<DockerContainer | null>(null)
  const [menu, setMenu] = useState<OpenMenu | null>(null)
  const [held, setHeld] = useState<Held[]>([])
  const holding = useMemo(() => ({ held, hold: (next: Held) => setHeld((held) => [...held, next]) }), [held])
  const drop = (gone: Held) => setHeld((held) => held.filter((other) => other !== gone))
  const waiting = useRef(held)
  useEffect(() => {
    waiting.current = held
  }, [held])
  const connected = lost === null
  // Once this view closes or its connection changes, nobody sees it coming or could still cancel it, so it doesn't happen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another connection calls it off.
  useEffect(
    () => () => {
      if (waiting.current.length === 0) return
      control.notify(waiting.current.map(({ spared }) => spared).join(" "))
      setHeld([])
    },
    [control, machine.id, connected],
  )
  /** The row whose log was opened, to come back to. */
  const from = useRef<Place | null>(null)
  /** Wide shows the list and what is opened from it side by side. The same elements serve both widths, so nothing is lost when it changes. */
  const split = width === "wide" && (kind === "container" || isSwarm(kind))
  const opened = open !== null || top !== undefined
  const covered = opened && !split
  const listColumn = useRef<HTMLDivElement>(null)
  const sideColumn = useRef<HTMLDivElement>(null)
  /** The row to give the keyboard back to once what it opened is closed. */
  const returning = useRef<string | null>(null)
  useLayoutEffect(() => {
    const id = returning.current
    if (opened || !id) return
    returning.current = null
    if (typingInTerminal()) return
    const row = CSS.escape(id)
    listColumn.current?.querySelector<HTMLElement>(`button[data-row="${row}"], [data-row="${row}"] > button:first-child`)?.focus({ preventScroll: true })
  })
  // What the keyboard was on may be covered now.
  useLayoutEffect(() => {
    if (covered && listColumn.current?.contains(document.activeElement)) sideColumn.current?.querySelector("button")?.focus()
  }, [covered])
  const container = open && state && nowOf(state, open)
  if (container && container.id !== open.id) setOpen(container)
  const toList = () => {
    if (from.current && container) from.current.id = container.id
    returning.current = container?.id ?? open?.id ?? null
    setOpen(null)
  }
  const running = state?.containers.filter(isUp).length ?? 0
  const part = manager ? `Manager, ${manager.nodes.length} ${manager.nodes.length === 1 ? "node" : "nodes"}` : null
  const status = lost ? "Not connected" : problem || (manager && swarmProblem) ? "Retrying" : !state ? "Connecting" : part ? (width === "compact" ? "Manager" : part) : `${running} running`
  const full = lost || problem || !state ? status : [part, `${running} of ${state.containers.length} containers running`, swarm?.type === "none" ? "Not in a swarm" : null].filter(Boolean).join(" · ")

  // The server's time at the look, and what has passed here since.
  const now = manager ? timeOf(manager.now) + (Date.now() - swarmLooked) || Date.now() : 0
  const clock = reachable && !swarmProblem && !tasksProblem ? now : null
  const trouble = manager && troubleOf(manager, now)
  const swarmTrouble = swarmProblem ?? tasksProblem ?? (swarm?.type === "broken" ? swarm.error : null)
  const stored = kind === "secrets" || kind === "configs"
  const { vault, problem: vaultProblem, refetch: lookAtVault } = useVault(site, reachable && manager !== null && stored, looked)
  const removeStack = useStackRemoval(machine, lookAtSwarm)
  const onStack = async (stack: string) => {
    if (await removeStack(stack)) left(stack)
  }
  const changeService = useChange(machine, lookAtSwarm)
  const changeNode = useNodeChange(machine, lookAtSwarm)
  /** Something was removed, and with it what may have had the keyboard. */
  const [removed, setRemoved] = useState(0)
  const change = async (service: SwarmService, what: ServiceChange) => {
    const done = await changeService(service, what)
    if (done && what.type === "remove") left(service.id)
    return done
  }
  const onNode = async (node: SwarmNode, what: NodeChange) => {
    if (manager && (await changeNode(manager, node, what)) && what === "remove") left(node.id)
  }
  const left = (id: string) => {
    setPath((path) => (path.some((opened) => opened.id === id) ? path.slice(0, path.findIndex((opened) => opened.id === id)) : path))
    setRemoved((times) => times + 1)
  }
  useEffect(() => {
    // Once the question and the menu have given the keyboard back, which may be to nothing.
    const frame = requestAnimationFrame(() => {
      if (removed && document.activeElement === document.body) listColumn.current?.querySelector<HTMLElement>("button[data-row], input")?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [removed])
  /** Nothing is changed on what can't be read anew. */
  const off = stale || swarmProblem !== null || tasksProblem !== null
  /** A right click on a name of the swarm. `id` is given for a row, which may be a service. */
  const onMenu = (event: MouseEvent, name: string, id?: string) => {
    event.preventDefault()
    const service = manager?.services.find((service) => service.id === id)
    const node = manager?.nodes.find((node) => node.id === id)
    const stack = manager?.services.some((service) => service.stack === id) ? id : undefined
    // A stack's name may be shown with its hidden marks spelled out, and is copied as it is.
    const copy: MenuItem = { label: "Copy name", run: () => void control.copyText(stack ?? name).then((result) => control.report(result)) }
    const list = event.currentTarget.closest("[data-rows]")
    const rootward = listColumn.current?.contains(event.currentTarget)
    const scale = () => {
      if (!service) return
      // Back leads to the row it was chosen from.
      spot(rootward ? 0 : path.length).current = { key: service.id, offset: list?.scrollTop ?? 0 }
      setScaling(service.id)
      show({ type: "service", id: service.id }, rootward ? [] : path)
    }
    const items: MenuItem[] =
      service && !off
        ? [{ label: "Scale", disabled: service.mode !== "replicated", run: scale }, ...serviceItems(service, (what) => void change(service, what), off), "divider", copy]
        : node && !off
          ? [...nodeItems(node, (what) => void onNode(node, what), off), "divider", copy]
          : stack && !off
            ? [...stackItems(() => void onStack(stack), off), "divider", copy]
            : [copy]
    setMenu({ x: event.clientX, y: event.clientY, align: "start", views: true, items })
  }
  const onMoreService = ({ currentTarget }: MouseEvent, items: MenuItem[]) => {
    const { right, bottom } = currentTarget.getBoundingClientRect()
    setMenu({ x: right, y: bottom + 4, align: "end", items })
  }
  const onMore = ({ currentTarget }: MouseEvent) => {
    const { left, bottom } = currentTarget.getBoundingClientRect()
    setMenu({ x: left, y: bottom + 4, align: "start", views: true, items: (manager ? FURTHER : KINDS.slice(1)).map((item) => ({ label: item.name, run: () => choose(item.kind) })) })
  }
  const tab = (value: Kind, name: string) => (
    <Button key={value} variant="ghost" size="row" aria-pressed={value === kind} onClick={() => choose(value)} className={manager ? "px-1.5" : "px-2"}>
      {name}
    </Button>
  )
  const show = (next: Opened, under: Opened[], byKeys = false) => {
    // What was left further in belonged to something else.
    spots.current.length = under.length + 1
    setStepped(byKeys)
    setOnly(null)
    setPicked(0)
    setPath([...under, next])
  }
  const goBack = () => {
    if (path.length === 1) returning.current = path[0].id
    setOnly(null)
    setPicked(0)
    setPath(path.slice(0, -1))
  }
  /** What every list of the swarm does, the one `depth` steps in. */
  const listProps = (depth: number) => ({
    stale: off,
    from: spot(depth),
    onMenu,
    onOpen: (next: Leads) => {
      if (next.type === "task") {
        setPicked((times) => times + 1)
        return setOnly(next.id)
      }
      setScaling(null)
      show(next, path.slice(0, depth))
    },
  })
  const rootList = (swarm: NonNullable<typeof manager>) => {
    const { name, none, hint } = SWARM.find((item) => item.kind === kind) ?? SWARM[0]
    if (stored && !vault) return vaultProblem ? <div className="flex-1" /> : <Loading on={machine.name} />
    const rows = stored ? storedRows(vault![kind], query) : swarmRows(swarm, kind as SwarmKind, query, now, troubled && kind === "services")
    if (rows.length === 0) return query.trim() ? <EmptyState title={`Nothing matches “${query.trim()}”.`} /> : <EmptyState title={troubled ? "Nothing is wrong now" : none} detail={troubled ? undefined : hint} />
    const step = split ? (next: Leads) => next.type !== "task" && show(next, [], true) : undefined
    return <SwarmList key={kind} label={name} rows={rows} {...listProps(0)} focus={false} columns={width === "medium"} current={split ? path[0]?.id : null} onStep={step} />
  }
  /** What is open, or in a wide tool with nothing open, all that needs a look. */
  const side = (swarm: NonNullable<typeof manager>) => {
    if (!top) {
      const rows = overviewRows(swarm, clock, now)
      if (rows.length === 0) return <EmptyState title="Nothing is wrong now" />
      return (
        <>
          <h2 className="flex h-bar shrink-0 items-center border-b px-4 text-label">Needs a look</h2>
          <SwarmList key="overview" label="Needs a look" rows={rows} {...listProps(0)} focus={false} />
        </>
      )
    }
    const inner = { ...listProps(path.length), focus: !typingInTerminal() }
    if (top.type === "stack") {
      const rows = stackServices(swarm, top.id, now)
      return rows.length === 0 ? <EmptyState title="This stack was removed." /> : <SwarmList key={`stack ${top.id}`} label={`Services of ${visible(top.id)}`} rows={rows} {...inner} />
    }
    const there = top.type === "service" ? swarm.services.some(({ id }) => id === top.id) : swarm.nodes.some(({ id }) => id === top.id)
    if (!there) return <EmptyState title={`This ${top.type} was removed.`} />
    const tasks = top.type === "node" ? swarm.tasks.filter(({ node }) => node === top.id) : ((tasksLooked > swarmLooked ? newer : null) ?? swarm.tasks.filter((task) => task.service === top.id))
    const rows = taskRows(swarm, tasks, top.type, clock)
    const list = rows.length === 0 ? <EmptyState title="No tasks" detail={top.type === "node" ? "Nothing runs on this node." : "Nothing was started for this service."} /> : <SwarmList key={`${top.type} ${top.id}`} label="Tasks" rows={rows} {...inner} current={only} />
    if (top.type === "node") return list
    const found = swarm.services.find(({ id }) => id === top.id)
    const narrowed = rows.find(({ key }) => key === only)
    if (narrowed) onlyNamed.current = narrowed.name
    const name = only ? onlyNamed.current || "One task" : null
    // Without a current look, nothing is known about the task.
    const past = only && clock !== null ? pastTask(tasks, rows, { id: only, name: name! }) : null
    const log = found && { id: found.id, name: name ?? found.name, up: !past, gone: false, service: { tail: tailFor(found.wanted), task: only } }
    const pick = ({ currentTarget }: MouseEvent) => {
      const { right, bottom } = currentTarget.getBoundingClientRect()
      const items: MenuItem[] = [{ label: "All replicas", run: () => setOnly(null) }, "divider", ...rows.map((row) => ({ label: `${row.name} · ${row.detail}`, run: () => setOnly(row.key) }))]
      setMenu({ x: right, y: bottom + 4, align: "end", views: true, items })
    }
    const which = (
      <Button variant="ghost" size="row" aria-haspopup="menu" title="Whose lines are shown" onClick={pick} className="max-w-36 gap-1 px-2">
        <span className="truncate">{name ? (past ? `${name}, old` : name) : "All"}</span>
        <ChevronDown />
      </Button>
    )
    const note = past && (
      <div role="status" className="flex shrink-0 items-center gap-2 border-t py-1 pr-2 pl-4 text-caption text-muted-foreground">
        <span className="min-w-0 flex-1 py-1">{past.said}</span>
        <Button variant="ghost" size="row" className="shrink-0 px-2 text-foreground" onClick={() => setOnly(past.next)}>
          {past.next ? "Show the new one" : "Show all"}
        </Button>
      </div>
    )
    const logView = log && <DockerLogs key={`${log.id} ${only}`} machine={machine} of={log} looked={swarmLooked} quiet={off} lost={lost !== null} extra={which} past={note} />
    return <ServiceViews key={top.id} tasks={list} log={logView} toLog={picked} wait={stepped} />
  }
  const heading = () => {
    if (!manager || !top) return null
    const found = top.type === "service" ? manager.services.find(({ id }) => id === top.id) : null
    const node = top.type === "node" ? manager.nodes.find(({ id }) => id === top.id) : null
    // As its row says it, without the word for all being well, which the count already tells.
    const said = found && swarmRows(manager, "services", "", now).find(({ key }) => key === found.id)?.detail.split(" · ").filter((part) => part !== "Running")
    const about = found
      ? [found.image, `${found.running} of ${found.wanted} running`, ...(said ?? [])]
      : node
        ? [swarmRows(manager, "nodes", "", now).find(({ key }) => key === node.id)?.detail, node.address]
        : []
    const name = found?.name ?? node?.name ?? (top.type === "stack" ? visible(top.id) : "Service")
    return (
      <>
        <div className="flex h-bar shrink-0 items-center gap-1 border-b px-2">
          <Button key={`${top.type} ${top.id}`} variant="ghost" size="icon" autoFocus={!split && !typingInTerminal()} aria-label="Back" title="Back (Escape)" onClick={goBack}>
            <ArrowLeft />
          </Button>
          <span title={name} onContextMenu={(event) => onMenu(event, name)} className="min-w-0 flex-1 truncate px-1 text-label">
            <bdi>{name}</bdi>
          </span>
          {found && <ServiceButtons key={found.id} machine={machine} service={found} off={off} change={change} focus={scaling === found.id} onMore={onMoreService} />}
          {top.type === "stack" && <StackButtons machine={machine} stack={top.id} off={off} remove={() => void onStack(top.id)} onMore={onMoreService} />}
          {node && <NodeButtons machine={machine} node={node} off={off} change={(what) => void onNode(node, what)} onMore={onMoreService} />}
        </div>
        {about.length > 0 && <p className="shrink-0 border-b px-4 py-2 text-caption wrap-anywhere text-muted-foreground select-text">{about.filter(Boolean).join(" · ")}</p>}
      </>
    )
  }
  const containerSide = () => {
    if (!open) return <EmptyState title="Choose a container to see its log." />
    return (
      <>
        <div className="flex h-bar shrink-0 items-center gap-1 border-b px-2">
          <Button variant="ghost" size="icon" autoFocus={!split && !typingInTerminal()} aria-label="Back to containers" title="Back to containers" onClick={toList}>
            <ArrowLeft />
          </Button>
          <span title={open.name} className="min-w-0 flex-1 truncate px-1 text-label">
            <bdi>{open.name}</bdi>
          </span>
          {container && <ContainerButtons container={container} logs={null} onRemoved={() => setOpen((now) => (now?.id === container.id ? null : now))} />}
        </div>
        <DockerLogs key={open.name} machine={machine} of={{ id: (container ?? open).id, name: (container ?? open).name, up: !!container && isUp(container), gone: !container }} looked={looked} quiet={lost !== null || problem !== null} lost={lost !== null} />
      </>
    )
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return
    const last = held.at(-1)
    if (last) drop(last)
    else if (top) goBack()
    else if (open) toList()
    else control.showTerminal()
  }
  return (
    <Look value={look}>
      <ShowMenu value={setMenu}>
        <Hold value={holding}>
          {/* Keys pressed in a menu or a dialog bubble up to here too, but not as its own. */}
          <div className="contents" onKeyDown={(event) => event.currentTarget.contains(event.target as Node) && onKeyDown(event)}>
            <MachineHeader title="Docker" name={machine.name} status={status} full={full} usable={!lost} />
            {lost && !state ? (
              <Lost text={lost} below={false} />
            ) : problem && !state ? (
              <div role="alert" className="m-auto">
                <EmptyState title={problem} detail="This tries again by itself.">
                  <Button onClick={retry}>Try again</Button>
                </EmptyState>
              </div>
            ) : (
              <>
                {!covered && (
                  <nav aria-label="Docker lists" className={cn("flex shrink-0 flex-wrap pt-2", manager ? "gap-0.5 px-1" : "gap-1 px-2", deciding && chosen === null && "invisible")}>
                    {manager ? (
                      <>
                        {(width === "compact" ? SWARM.slice(0, 3) : SWARM).map((item) => tab(item.kind, item.name))}
                        {tab("container", "Containers")}
                        {width !== "compact" ? (
                          KINDS.slice(1).map((item) => tab(item.kind, item.name))
                        ) : (
                          // Its name stays, so that the row never grows. The field below names the list.
                          <Button variant="ghost" size="row" aria-haspopup="menu" title={FURTHER.find((item) => item.kind === kind)?.name} aria-pressed={FURTHER.some((item) => item.kind === kind)} onClick={onMore} className="gap-1 px-1.5">
                            More
                            <ChevronDown />
                          </Button>
                        )}
                      </>
                    ) : (
                      KINDS.map((item) => tab(item.kind, item.name))
                    )}
                  </nav>
                )}
                <div className={cn("relative flex min-h-0 flex-1", split && "mt-2 border-t")}>
                  <div ref={listColumn} data-column="list" inert={covered} className={cn("flex min-h-0 min-w-0 flex-col", split ? "w-2/5 shrink-0 border-r" : "flex-1", covered && "invisible absolute inset-0")}>
                    <SearchField
                      label={`Filter ${isSwarm(kind) ? kind : `${kind}s`}`}
                      value={query}
                      onChange={setQuery}
                      // From the field, Down leads into the list.
                      onDown={isSwarm(kind) ? () => listColumn.current?.querySelector<HTMLElement>("button[data-row][aria-current], button[data-row]")?.focus() : undefined}
                    />
                    {!state || deciding ? <Loading on={machine.name} /> : isSwarm(kind) ? (manager ? rootList(manager) : <div className="flex-1" />) : <Rows key={kind} state={state} kind={kind} query={query} from={from} current={split ? (container?.id ?? open?.id) : undefined} onOpen={setOpen} />}
                    {/* While only those are shown, the way back stays. */}
                    {(trouble || (troubled && kind === "services")) && isSwarm(kind) && (
                      <button
                        type="button"
                        aria-pressed={troubled}
                        title={troubled ? "Show all services" : "Show these services"}
                        onClick={() => {
                          const only = !(troubled && kind === "services")
                          if (kind !== "services") choose("services")
                          setTroubled(only)
                        }}
                        className="flex shrink-0 items-center gap-2 border-t px-4 py-2 text-left text-caption hover:bg-hover focus-visible:ring-inset aria-pressed:bg-muted"
                      >
                        {trouble && <span className="size-2 shrink-0 rounded-full bg-peach" />}
                        {trouble ?? "Show all services"}
                      </button>
                    )}
                  </div>
                  {(split || opened) && (
                    <div ref={sideColumn} data-column="side" className="flex min-h-0 min-w-0 flex-1 flex-col">
                      {open ? (
                        containerSide()
                      ) : manager && isSwarm(kind) ? (
                        <>
                          {heading()}
                          {side(manager)}
                        </>
                      ) : split && kind === "container" ? (
                        containerSide()
                      ) : null}
                    </div>
                  )}
                </div>
              </>
            )}
            {!lost && (swarm?.type === "worker" || swarm?.type === "locked") && (
              <p role="status" className="shrink-0 border-t px-4 py-2 text-caption wrap-anywhere text-muted-foreground select-text">
                {swarm.type === "worker" ? workerNote(machine.name, swarm.managers) : `The swarm on ${machine.name} is locked. Unlock it there with docker swarm unlock.`}
              </p>
            )}
            {held.map((item) => (
              <Coming key={item.id} held={item} onOver={() => drop(item)} />
            ))}
            {lost && state && <Lost text={lost} below />}
            {!lost && problem && state && <Trouble text={problem} trying={trying} onRetry={retry} />}
            {reachable && state && (swarmTrouble ?? vaultProblem) && <Trouble text={(swarmTrouble ?? vaultProblem)!} trying={false} onRetry={() => void (swarmTrouble ? lookAtSwarm() : lookAtVault())} />}
          </div>
          <PointMenu point={stale && !menu?.views ? null : menu} align={menu?.align} onClose={() => setMenu(null)} items={menu?.items ?? []} />
        </Hold>
      </ShowMenu>
    </Look>
  )
}

/** Its time runs only while it is in view. */
function Coming({ held, onOver }: { held: Held; onOver(): void }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: drawing it again doesn't start its time again.
  useEffect(() => {
    const timer = setTimeout(() => {
      held.run()
      onOver()
    }, GRACE)
    return () => clearTimeout(timer)
  }, [held])
  return (
    <div role="status" className="flex shrink-0 items-center gap-2 border-t py-2 pr-2 pl-4 text-caption">
      <span className="min-w-0 flex-1 wrap-anywhere">{held.text}</span>
      <Button variant="ghost" size="row" title="Cancel (Escape)" onClick={onOver}>
        Cancel
      </Button>
    </div>
  )
}

const Loading = ({ on }: { on: string }) => (
  <p role="status" className="m-auto flex items-center gap-2 text-caption text-muted-foreground">
    <LoaderCircle className="size-3.5 animate-spin" />
    Connecting to Docker on {on}
  </p>
)

export function SearchField({ label, value, onChange, onDown, className, children }: { label: string; value: string; onChange(value: string): void; onDown?(): void; className?: string; children?: ReactNode }) {
  const field = useRef<HTMLInputElement>(null)
  const clear = ({ currentTarget }: MouseEvent) => {
    // The button leaves now, so the keyboard goes back to the field.
    if (document.activeElement === currentTarget) field.current?.focus()
    onChange("")
  }
  return (
    <div className={cn("shrink-0 border-b p-2", className)}>
      <div className="flex h-9 items-center gap-2 rounded-lg border border-input bg-card px-3 transition-shadow has-[input:focus]:border-ring has-[input:focus]:ring-3 has-[input:focus]:ring-brand-halo">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          ref={field}
          aria-label={label}
          placeholder={label}
          spellCheck={false}
          autoComplete="off"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && onDown) {
              event.preventDefault()
              return onDown()
            }
            if (event.key !== "Escape" || !value) return
            event.preventDefault()
            onChange("")
          }}
          className="h-full min-w-0 flex-1 bg-transparent text-ui outline-none select-text placeholder:text-muted-foreground"
        />
        {children}
        {value && (
          <Button variant="ghost" size="mini" aria-label="Clear" title="Clear (Escape)" onClick={clear}>
            <X />
          </Button>
        )}
      </div>
    </div>
  )
}

type Place = { id: string; offset: number }

/** A click in a tool leaves the keyboard in the terminal, and what it opens shouldn't take it either. */
const typingInTerminal = () => document.activeElement?.closest(".terminal-host") != null

type RowsProps = { state: DockerState; kind: Listed; query: string; from: RefObject<Place | null>; /** The container whose log is beside the list. */ current?: string; onOpen(container: DockerContainer): void }

function Rows({ state, kind, query, from, current, onOpen }: RowsProps) {
  const { stale } = useContext(Look)
  const rows = useMemo(() => rowsOf(state, kind, query), [state, kind, query])
  const list = useRef<HTMLDivElement>(null)
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => list.current,
    estimateSize: (index) => (rows[index].type === "project" ? HEADING : ROW),
    getItemKey: (index) => rows[index].key,
    paddingEnd: END,
    overscan: 6,
    initialOffset: () => from.current?.offset ?? 0,
  })
  const back = useRef(typingInTerminal() ? null : (from.current?.id ?? null))
  useEffect(() => {
    if (!back.current) return
    // The row is there only once the list has been measured. When its container was removed, the first one there stands in.
    const at = rows.some(({ key }) => key === back.current) ? `="${CSS.escape(back.current)}"` : ""
    const row = list.current?.querySelector<HTMLElement>(`[data-row${at}] > button:first-child`)
    if (!row) return
    back.current = null
    row.focus({ preventScroll: true })
  })
  const openRow = (container: DockerContainer) => {
    from.current = { id: container.id, offset: list.current?.scrollTop ?? 0 }
    onOpen(container)
  }
  // Sizes are remembered by place, and a new list has other rows in those places.
  useEffect(() => virtual.measure(), [virtual, rows])
  if (rows.length === 0) {
    const { none, hint } = KINDS.find((item) => item.kind === kind) ?? KINDS[0]
    return query.trim() ? <EmptyState title={`Nothing matches “${query.trim()}”.`} /> : <EmptyState title={none} detail={hint} />
  }
  return (
    <div ref={list} data-rows aria-label={`${kind}s`} className={cn("soft-edges corner-scrollbar min-h-0 flex-1 overflow-y-scroll", stale && "opacity-60")}>
      <div style={{ height: virtual.getTotalSize() }} className="relative">
        {virtual.getVirtualItems().map(({ index, key, start, size }) => (
          <div key={key} style={{ transform: `translateY(${start}px)`, height: size }} className="absolute inset-x-0 top-0">
            <Row row={rows[index]} current={rows[index].key === current} onOpen={openRow} />
          </div>
        ))}
      </div>
    </div>
  )
}

function Row({ row, current, onOpen }: { row: DockerRow; current: boolean; onOpen(container: DockerContainer): void }) {
  const control = useControl()
  const { lost } = useContext(Look)
  if (row.type === "project") {
    const heading = (
      <span title={row.name} className="min-w-0 flex-1 truncate">
        {row.name}
      </span>
    )
    const className = "h-full pl-4 text-caption text-muted-foreground"
    return row.project ? (
      <ProjectButtons project={row.project} up={row.up} down={row.down} className={className}>
        {heading}
      </ProjectButtons>
    ) : (
      <div className={cn("flex items-center", className)}>{heading}</div>
    )
  }
  const text = (
    <span className="flex min-w-0 flex-col text-left">
      <span title={row.name} className="truncate text-ui text-foreground">
        {row.name}
      </span>
      <span title={row.detail} className="truncate text-caption text-muted-foreground">{row.detail}</span>
    </span>
  )
  const { container } = row
  const className = cn("h-full border-b pl-4", !lost && "hover:bg-hover", current && "bg-muted")
  if (container)
    return (
      <ContainerButtons container={container} logs={() => onOpen(container)} className={className}>
        <button type="button" aria-current={current || undefined} aria-disabled={lost} title={lost ? undefined : "Show its log"} onClick={() => !lost && onOpen(container)} className="flex h-full min-w-0 flex-1 items-center gap-3 rounded-xs">
          <Mark container={container} />
          {text}
        </button>
      </ContainerButtons>
    )
  const label = <span className="flex min-w-0 flex-1 items-center">{text}</span>
  if (row.fixed === "built in") return <div className={cn("flex items-center", className)}>{label}</div>
  return (
    <Actions
      id={row.id}
      name={row.name}
      className={className}
      items={(act) => [
        { label: "Copy name", run: () => void control.copyText(row.name).then((result) => control.report(result)) },
        "divider",
        { label: row.fixed ? "Remove (in use)" : "Remove", disabled: row.fixed !== null, destructive: true, run: () => act(row.kind, "remove", row.id, row.name) },
      ]}
    >
      {label}
    </Actions>
  )
}

/** The words beside it say the same. */
const Mark = ({ container }: { container: DockerContainer }) => (
  <span
    className={cn(
      "size-2 shrink-0 rounded-full",
      ["restarting", "dead"].includes(container.state) || container.status.includes("unhealthy") ? "bg-peach" : isUp(container) ? "bg-success" : "border-[1.5px] border-input",
    )}
  />
)

type Act = (kind: DockerKind, action: DockerAction, id: string, name: string, after?: () => void) => void

/** A row with one direct action, and the rest in a menu that a right click opens too. While something runs, the first button shows it, and none of them moves. */
function Actions({ id, name, className, children, direct, items }: { id: string; name: string; className?: string; children?: ReactNode; direct?: (act: Act, busy: boolean) => ReactNode; items(act: Act): MenuItem[] }) {
  const control = useControl()
  const machine = useContext(On)
  const { looked, stale, refetch } = useContext(Look)
  const acting = useApp((state) => state.dockerBusy.includes(busyKey(machine.id, id)))
  /** Docker is done, but the list shows how it was until it was read at this time. */
  const [settled, setSettled] = useState(0)
  const { held } = useContext(Hold)
  const busy = acting || looked < settled || held.some((other) => other.id === id)
  const showMenu = useContext(ShowMenu)
  const act: Act = async (kind, action, target, label, after) => {
    const result = await control.dockerAct(machine, kind, action, target, label)
    control.report(result, control.aboutDocker(machine, target))
    if (!result.ok) return
    setSettled(Number.POSITIVE_INFINITY)
    setSettled((await refetch()).dataUpdatedAt)
    after?.()
  }
  const onMore = ({ currentTarget }: MouseEvent) => {
    const { right, bottom } = currentTarget.getBoundingClientRect()
    showMenu({ x: right, y: bottom + 4, align: "end", items: items(act) })
  }
  const onContextMenu = ({ clientX, clientY }: MouseEvent) => {
    if (!busy && !stale) showMenu({ x: clientX, y: clientY, align: "start", items: items(act) })
  }
  return (
    <div data-row={id} onContextMenu={onContextMenu} className={cn("flex items-center gap-1", className)}>
      {children}
      {direct?.(act, busy)}
      <Button
        variant="ghost"
        size="icon"
        disabled={busy || stale}
        focusableWhenDisabled
        aria-label={busy && !direct ? `Working on ${name}` : `More for ${name}`}
        title="More"
        onClick={onMore}
        className={busy && !direct ? "data-disabled:opacity-100" : undefined}
      >
        {busy && !direct ? <LoaderCircle className="animate-spin" /> : <Ellipsis />}
      </Button>
    </div>
  )
}

function ContainerButtons({ container, logs, onRemoved, className, children }: { container: DockerContainer; logs: (() => void) | null; onRemoved?(): void; className?: string; children?: ReactNode }) {
  const control = useControl()
  const machine = useContext(On)
  const { stale } = useContext(Look)
  const { id, name } = container
  const up = isUp(container)
  const shell = () => control.report(control.openContainerShell(machine, id, name))
  return (
    <Actions
      id={id}
      name={name}
      className={className}
      direct={(act, busy) => (
        <>
          {!logs && up && (
            <Button variant="ghost" size="icon" aria-label={`Open a shell in ${name}`} title="Open a shell" disabled={stale} focusableWhenDisabled onClick={shell}>
              <SquareTerminal />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            disabled={busy || stale}
            focusableWhenDisabled
            aria-label={busy ? `Working on ${name}` : `${up ? "Stop" : "Start"} ${name}`}
            title={up ? "Stop" : "Start"}
            onClick={() => act("container", up ? "stop" : "start", id, name)}
            className={busy ? "data-disabled:opacity-100" : undefined}
          >
            {busy ? <LoaderCircle className="animate-spin" /> : up ? <CircleStop /> : <CirclePlay />}
          </Button>
        </>
      )}
      items={(act) => [
        ...(logs ? [{ label: "Show log", run: logs }] : []),
        { label: "Open a shell", disabled: !up, run: shell },
        { label: "Restart", run: () => act("container", "restart", id, name) },
        { label: "Copy name", run: () => void control.copyText(name).then((result) => control.report(result)) },
        "divider",
        // Docker removes only what isn't running, and nothing is forced here.
        { label: up ? "Remove (stop it first)" : "Remove", disabled: up, destructive: true, run: () => act("container", "remove", id, name, onRemoved) },
      ]}
    >
      {children}
    </Actions>
  )
}

function ProjectButtons({ project, up, down, className, children }: { project: string; up: boolean; down: boolean; className: string; children: ReactNode }) {
  const { hold } = useContext(Hold)
  return (
    <Actions
      id={project}
      name={project}
      className={className}
      items={(act) => [
        { label: "Start all", disabled: !down, run: () => act("project", "start", project, project) },
        { label: "Stop all", disabled: !up, run: () => hold({ id: project, text: `Stopping all of ${project} in a moment`, spared: `${project} wasn’t stopped.`, run: () => act("project", "stop", project, project) }) },
        {
          label: "Restart all",
          run: () => {
            const run = () => act("project", "restart", project, project)
            // With nothing running there is nothing to interrupt.
            if (up) hold({ id: project, text: `Restarting all of ${project} in a moment`, spared: `${project} wasn’t restarted.`, run })
            else run()
          },
        },
        "divider",
        { label: "Take down", destructive: true, run: () => act("project", "remove", project, project) },
      ]}
    >
      {children}
    </Actions>
  )
}
