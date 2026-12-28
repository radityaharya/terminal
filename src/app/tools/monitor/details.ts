import { useEffect, useRef, useState } from "react"
import type { Machine } from "@/control/store"
import type { Process, ProcessDetail } from "@/ipc/bindings"
import { useControl } from "../../context"

/** As many as one asking answers. */
const MOST = 200

/** A process that has started another program is another one here. */
const keyOf = ({ pid, started, name }: Process) => `${pid} ${started} ${name}`

/** User and command of the processes that are wanted, each asked for once. With `forget` nothing of them is kept. */
export function useDetails(machine: Machine, wanted: () => Process[], ask: boolean, forget: boolean) {
  const control = useControl()
  const known = useRef(new Map<string, ProcessDetail | null>())
  const asking = useRef(false)
  const [read, setRead] = useState(0)
  useEffect(() => {
    if (forget) known.current.clear()
    if (!ask || asking.current) return
    const missing = wanted().filter((process) => !known.current.has(keyOf(process))).slice(0, MOST)
    if (missing.length === 0) return
    asking.current = true
    void control.processDetails(machine, missing.map(({ pid, started }) => ({ pid, started }))).then((result) => {
      asking.current = false
      // A failure is asked again with a later reading.
      if (!result.ok) return
      for (const process of missing) known.current.set(keyOf(process), result.value.find(({ pid, started }) => pid === process.pid && started === process.started) ?? null)
      setRead((read) => read + 1)
    })
  })
  return { of: (process: Process) => known.current.get(keyOf(process)) ?? undefined, read }
}
