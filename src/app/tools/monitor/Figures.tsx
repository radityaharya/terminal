import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import type { Process, Space, SystemSample } from "@/ipc/bindings"
import { cn } from "@/lib/utils"
import { sizeOf } from "../docker"
import { fullest, isFull, isSwapping, memoryParts, percent, rate, share, topOf, usedOf } from "../monitor"
import type { Room } from "../room"
import { Sensors } from "./Sensors"
import { agoOf, awayIn, awayPath, type Figure as Charted, type History, HOUR, linePath, type Reach, SPAN, spanOf, valuesIn } from "./history"

const most = (processes: Process[], by: "cpu" | "memory") => processes.reduce<Process | null>((most, process) => (most && most[by] >= process[by] ? most : process), null)

type FiguresProps = { sample: SystemSample; history: History; /** How far back the charts go. */ range: Reach; onRange(range: Reach): void; room: Room; /** What is shown is from now. */ current: boolean }

/** In a low window only the numbers and warnings stay, so that the list below has room. From medium on every figure has its chart, and a wide one says what each is made up of. */
export function Figures({ sample, history, range: chosen, onRange, room: { width, low }, current }: FiguresProps) {
  const { cores, coreShares, load, memory, swap, disks, drives, cards, processes } = sample
  const all = disks.map(({ mount, space }) => `${mount}: ${usedOf(space)}`).join("\n")
  const wide = width === "wide"
  const medium = width === "medium"
  const tight = low && !wide
  const fills = fullest(disks, width === "compact" || tight).map(({ mount, space }) => ({ name: mount, space, warns: isFull(space), title: all, half: medium && !low && !isFull(space) }))
  if (isSwapping(swap)) fills.push({ name: "Swap", space: swap, warns: true, title: usedOf(swap), half: false })
  // A wide column scrolls, so what warns stands near its top.
  const first = wide ? fills.filter(({ warns }) => warns) : []
  const fill = (row: (typeof fills)[number]) => <Fill key={row.name} {...row} drawn={wide} />
  const [busiest, largest] = wide ? [most(processes, "cpu"), most(processes, "memory")] : []
  // Little room has no way to choose, and shows what is newest.
  const ranges = width !== "compact" && !tight
  const range = ranges ? chosen : SPAN
  const chart = (figure: Charted) => {
    const rates = figure === "network" ? 100_000 : figure === "disk" ? 1_000_000 : null
    const top = rates ? topOf(valuesIn(history, figure, range), rates) : 100
    return <Chart history={history} range={range} figures={[figure]} top={top} label={rates ? rate : percent} current={current} className="h-14" />
  }
  const words = coreShares.length > 1 ? `${cores} cores, busiest ${percent(Math.max(...coreShares))}` : undefined
  return (
    <div className={cn("shrink-0", wide ? "corner-scrollbar w-2/5 overflow-y-auto py-2" : cn((medium || tight) && "grid grid-cols-2", tight ? "py-1" : "py-2"))}>
      {ranges && (
        <div className="col-span-full flex min-h-8 flex-wrap items-center gap-x-2 px-4 text-caption text-muted-foreground">
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {awayIn(history, range).length > 0 && (
              <>
                <svg aria-hidden="true" viewBox="0 0 16 2" className="h-0.5 w-4 shrink-0">
                  <path d="M1 1H16" strokeWidth="2" className={cn("stroke-foreground", DOTTED)} />
                </svg>
                <span>Average while the monitor was closed</span>
              </>
            )}
          </span>
          <span className="-mr-2 flex">
            {([SPAN, HOUR] as const).map((id) => (
              <Button key={id} variant="ghost" size="row" aria-pressed={id === range} onClick={() => onRange(id)} className="px-2 text-caption">
                {id === SPAN ? "2 minutes" : "1 hour"}
              </Button>
            ))}
          </span>
        </div>
      )}
      <div>
        <Figure name="CPU" value={percent(sample.cpu)} detail={width === "compact" ? undefined : words} low={low && width === "compact"} line={medium ? undefined : LINES.cpu} />
        {medium && !low && chart("cpu")}
      </div>
      <div>
        <Figure name="Memory" value={percent(share(memory))} detail={`${usedOf(memory)}${swap.used > 0 ? `, swap ${sizeOf(swap.used)}` : ""}`} low={low && width === "compact"} line={medium ? undefined : LINES.memory} />
        {medium && !low && chart("memory")}
      </div>
      {first.map(fill)}
      {!medium && !tight && <Chart history={history} range={range} figures={["cpu", "memory"]} top={100} label={percent} current={current} className={wide && !low ? "h-40" : "h-24"} />}
      {wide && (
        <>
          {coreShares.length > 1 && <Cores shares={coreShares} />}
          {load && <Load load={load} cores={cores} />}
          <MemoryParts sample={sample} />
          {busiest && <Figure name="Most CPU" value={percent(busiest.cpu)} detail={busiest.name} low={false} />}
          {largest && <Figure name="Most memory" value={sizeOf(largest.memory)} detail={largest.name} low={false} />}
        </>
      )}
      <div>
        <Figure name="Network" value={rate(sample.received + sample.sent)} detail={`${rate(sample.received)} in, ${rate(sample.sent)} out`} low={tight} />
        {width !== "compact" && !low && chart("network")}
        {/* A single one is the figure above. */}
        {wide && cards.length > 1 && cards.map(({ name, received, sent }, index) => <Part key={`${name} ${index}`} name={name} detail={`${rate(received)} in, ${rate(sent)} out`} />)}
      </div>
      <div>
        <Figure name="Disk" value={rate(sample.diskRead + sample.diskWritten)} detail={`${rate(sample.diskRead)} read, ${rate(sample.diskWritten)} written`} low={tight} />
        {width !== "compact" && !low && chart("disk")}
      </div>
      {/* It reaches further back than a first look does. */}
      {medium && !low && load && (
        <div className="col-span-full">
          <Load load={load} cores={cores} />
        </div>
      )}
      {fills.filter((row) => !first.includes(row)).map(fill)}
      {wide &&
        drives.map(({ name, read, written, busy }, index) => (
          <Part key={`${name} ${index}`} name={name} detail={drives.length > 1 ? `${rate(read)} read, ${rate(written)} written` : ""} title="The part of the time it had something to do. A fast disk may still do more at 100%.">
            busy {percent(busy)}
          </Part>
        ))}
      {width !== "compact" && !tight && <Sensors wide={wide} />}
    </div>
  )
}

const Load = ({ load, cores }: { load: number[]; cores: number }) => (
  <Figure
    name="Load"
    value={load.map((value) => value.toFixed(value < 10 ? 1 : 0)).join("  ")}
    detail={load[0] > cores ? `more than ${cores === 1 ? "the one core" : `the ${cores} cores`}` : "over 1, 5 and 15 minutes"}
    title={`How many programs were running or waiting, on average over the last 1, 5 and 15 minutes. Above ${cores} there are more than the machine has cores. Waiting for a disk counts too.`}
    low={false}
  />
)

/** Above this many, bars side by side would be too thin to see. */
const BARS = 32

/** How busy each core is, from the bottom up. */
function Cores({ shares }: { shares: number[] }) {
  const many = shares.length > BARS
  return (
    <div aria-hidden="true" data-cores title="Each core by itself" className={cn("flex px-4 py-2", many ? "flex-wrap gap-0.5" : "h-14 gap-1")}>
      {shares.map((value, index) => (
        <span key={index} className={cn("flex flex-col justify-end overflow-hidden rounded-mini bg-muted", many ? "size-4" : "min-w-0 flex-1")}>
          <span style={{ height: `${value}%` }} className="bg-foreground" />
        </span>
      ))}
    </div>
  )
}

const PARTS = {
  used: { name: "Programs and system", color: "bg-foreground", title: undefined },
  cache: { name: "Cache", color: "bg-input", title: "Files kept at hand. Programs get this memory when they need it." },
  free: { name: "Free", color: "bg-muted", title: undefined },
}

function MemoryParts({ sample }: { sample: SystemSample }) {
  const parts = memoryParts(sample)
  if (!parts) return null
  const shown = (["used", "cache", "free"] as const).map((id) => ({ ...PARTS[id], id, bytes: parts[id] }))
  return (
    <div data-memory className="px-4 py-2">
      <div aria-hidden="true" className="flex h-2 gap-px overflow-hidden rounded-full">
        {shown.map(({ id, color, bytes }) => (
          <span key={id} style={{ width: `${(bytes / sample.memory.total) * 100}%` }} className={color} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 pt-1 text-caption text-muted-foreground">
        {shown.map(({ id, name, color, title, bytes }) => (
          <span key={id} title={title} className="flex items-center gap-1">
            <span aria-hidden="true" className={cn("size-2 rounded-full", color)} />
            {name} {sizeOf(bytes)}
          </span>
        ))}
      </div>
    </div>
  )
}

/** One of several disks or network cards. */
const Part = ({ name, detail, title, children }: { name: string; detail: string; title?: string; children?: ReactNode }) => (
  <dl title={title} className="flex h-6 items-center gap-2 px-4 text-caption text-muted-foreground">
    <dt title={name} className="min-w-0 flex-1 truncate">
      <bdi>{name}</bdi>
    </dt>
    <dd className="shrink-0">{detail}</dd>
    {children && <dd className="min-w-16 shrink-0 text-right">{children}</dd>}
  </dl>
)

/** Memory is dashed, so that the two are told apart without their colours. */
const LINES = { cpu: "stroke-foreground", memory: "stroke-brand-text [stroke-dasharray:4_3]", network: "stroke-foreground", disk: "stroke-foreground" }

const DOTTED = "[stroke-dasharray:1_4] [stroke-linecap:round]"

/** Up to the last two minutes, or the last hour. Only the lines change with a new sample, and nothing moves in between. */
function Chart({ history, range, figures, top, label, current, className }: { history: History; range: Reach; figures: (keyof typeof LINES)[]; top: number; label(value: number): string; current: boolean; className: string }) {
  return (
    <div aria-hidden="true" data-chart title={awayIn(history, range).length > 0 ? "Dotted: average while the monitor was closed" : undefined} className="grid grid-cols-[1fr_auto] gap-x-2 px-4 text-caption text-muted-foreground">
      {/* Half a line of text above and below, so that each number stands at the middle of its line. */}
      <div className={cn("py-2", className)}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="size-full overflow-visible fill-none [&>*]:[vector-effect:non-scaling-stroke]">
          <path d="M0 0H100M0 50H100M0 100H100" className="stroke-border" />
          {figures.map((figure) => (
            <path key={figure} d={linePath(history, figure, top, range)} strokeWidth="1.5" className={cn(LINES[figure], range === HOUR && "[stroke-linecap:round]")} />
          ))}
          {figures.map((figure) => (
            <path key={figure} data-away d={awayPath(history, figure, top, range)} strokeWidth="1.5" className={cn("stroke-foreground", DOTTED)} />
          ))}
        </svg>
      </div>
      {/* Rates need this much, and then charts below each other end at the same place. */}
      <div className={cn("flex flex-col justify-between text-right tabular-nums", label === rate && "min-w-16")}>
        <span>{label(top)}</span>
        <span>{label(top / 2)}</span>
        <span>0</span>
      </div>
      <div className="flex justify-between">
        <span>{agoOf(spanOf(history, range))}</span>
        <span>{current ? "Now" : "Last read"}</span>
      </div>
    </div>
  )
}

/** How full something is. In little room it has the whole width, so that its name can be read. */
const Fill = ({ name, space, warns, title, half = false, drawn }: { name: string; space: Space; warns: boolean; title?: string; /** Two stand side by side. */ half?: boolean; /** With a bar, where there is room for one. */ drawn: boolean }) => (
  // With a bar there is room for the whole name, on a line of its own when it needs one.
  <dl data-fill={name} title={title} className={cn("flex items-center gap-x-2 px-4", drawn ? "min-h-7 flex-wrap py-1" : "h-7", !half && "col-span-full")}>
    <dt className={cn("flex items-center gap-2 text-label", drawn ? "max-w-full" : "min-w-0 flex-1")}>
      <bdi className={drawn ? "min-w-0 wrap-anywhere" : "truncate"}>{name}</bdi>
      {warns && <span className="size-2 shrink-0 rounded-full bg-peach" />}
    </dt>
    <dd className={cn("flex shrink-0 items-center gap-2", drawn && "ml-auto")}>
      <span className="text-caption text-muted-foreground">{usedOf(space)}</span>
      {drawn && (
        <span aria-hidden="true" className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
          <span style={{ width: `${share(space)}%` }} className={cn("block h-full", warns ? "bg-peach" : "bg-foreground")} />
        </span>
      )}
      <span className="tabular-nums text-meta">{percent(share(space))} full</span>
    </dd>
  </dl>
)

/** In little room only the number stays, and the rest is in its tooltip. */
function Figure({ name, value, detail, title = detail, low, line }: { name: string; value: string; detail?: string; title?: string; low: boolean; /** Its line in the chart. */ line?: string }) {
  return (
    <dl data-figure={name} title={title} className="flex h-7 items-center gap-2 px-4">
      <dt className="flex shrink-0 items-center gap-2 text-label">
        {line && !low && (
          <svg aria-hidden="true" viewBox="0 0 16 2" className="h-0.5 w-4">
            <path d="M0 1H16" strokeWidth="2" className={line} />
          </svg>
        )}
        {name}
      </dt>
      <dd className="min-w-0 flex-1 truncate text-caption text-muted-foreground">{!low && detail}</dd>
      <dd className="shrink-0 tabular-nums text-meta whitespace-pre">{value}</dd>
    </dl>
  )
}
