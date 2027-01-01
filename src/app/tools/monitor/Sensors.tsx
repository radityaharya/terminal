import { useRef } from "react"
import type { Gpu, Sensors as Read, Temperature } from "@/ipc/bindings"
import { useControl } from "../../context"
import { sizeOf } from "../docker"
import { percent } from "../monitor"
import { useSite } from "../OnMachine"
import { usePoll } from "./services"

const EVERY = 2000
/** Temperatures change slowly and cost the most. */
const TEMPERATURES_EVERY = 10_000

/**
 * Temperatures, graphics cards and pressure. It reads only while it is on screen, and pressure alone
 * unless the tool is wide. What a machine can't tell has no line.
 */
export function Sensors({ wide }: { wide: boolean }) {
  const control = useControl()
  const { machine, lost } = useSite()
  const last = useRef<{ at: number; temperatures: Temperature[] }>({ at: 0, temperatures: [] })
  const ask = async () => {
    const due = wide && Date.now() - last.current.at >= TEMPERATURES_EVERY - EVERY / 2
    const result = await control.machineSensors(machine, wide, due)
    if (result.ok && result.value.temperatures) last.current = { at: Date.now(), temperatures: result.value.temperatures }
    return result
  }
  const { value } = usePoll<Read>(ask, EVERY, !lost, wide ? "all" : "pressure")
  if (!value) return null
  return <Shown wide={wide} read={value} temperatures={last.current.temperatures} />
}

export function Shown({ wide, read: { gpus, pressure }, temperatures }: { wide: boolean; read: Read; temperatures: Temperature[] }) {
  // One that is too hot is the one to show.
  const first = temperatures.find(({ hot }) => hot) ?? temperatures[0]
  return (
    <div data-sensors className="col-span-full">
      {wide && first && (
        <>
          <Row name="Temperature" value={degrees(first)} detail={first.name} warns={first.hot} title={temperatures.map((one) => `${one.name}: ${degrees(one)}`).join("\n")} />
          {temperatures
            .filter((one) => one !== first)
            .map((one) => (
              <dl key={one.name} className="flex h-6 items-center gap-2 px-4 text-caption text-muted-foreground">
                <dt className="flex min-w-0 flex-1 items-center gap-2">
                  <bdi className="truncate">{one.name}</bdi>
                  {one.hot && <Warning />}
                </dt>
                <dd className="shrink-0">{degrees(one)}</dd>
              </dl>
            ))}
        </>
      )}
      {wide && gpus.map((gpu, index) => <Card key={index} name={gpus.length > 1 ? `GPU ${index + 1}` : "GPU"} {...gpu} />)}
      {pressure && (
        <Row
          name="Pressure"
          detail={`CPU ${percent(pressure.cpu)}, memory ${percent(pressure.memory)}, disk ${percent(pressure.disk)}`}
          title="The part of the last 10 seconds in which at least one program had to wait for the processor, for memory or for a disk."
        />
      )}
    </div>
  )
}

const degrees = ({ celsius }: Temperature) => `${Math.round(celsius)} °C`

const Card = ({ name, asleep, busy, memory }: Gpu & { name: string }) => (
  <Row name={name} value={asleep ? "asleep" : busy === null ? undefined : percent(busy)} detail={memory ? `${sizeOf(memory.used)} of ${sizeOf(memory.total)} memory` : undefined} />
)

const Warning = () => <span role="img" aria-label="Too hot" className="size-2 shrink-0 rounded-full bg-peach" />

function Row({ name, value, detail, title = detail, warns = false }: { name: string; value?: string; detail?: string; title?: string; warns?: boolean }) {
  return (
    <dl data-figure={name} title={title} className="flex h-7 items-center gap-2 px-4">
      <dt className="flex shrink-0 items-center gap-2 text-label">
        {name}
        {warns && <Warning />}
      </dt>
      <dd className="min-w-0 flex-1 truncate text-caption text-muted-foreground">{detail}</dd>
      {value !== undefined && <dd className="shrink-0 tabular-nums text-meta">{value}</dd>}
    </dl>
  )
}
